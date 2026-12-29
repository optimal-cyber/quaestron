import { prisma } from '@/lib/db'
import { findAlias } from '@/lib/match/aliases'
import { matchRecipient, normalizeUei, type MatchVerdict, type RecipientProfile } from '@/lib/match/recipient'

/**
 * The only code that may put a federal award on a vendor.
 *
 * `Contract` holds confirmed awards and nothing else, so every page that reads
 * it is right without remembering a filter. Exact-name matches and ownership
 * conflicts go to AwardMatchReview for a person to settle.
 */

export interface AwardRow {
  /** Contract number. NOT unique: order numbers repeat across parent contracts. */
  piid: string
  /** USAspending's unique id, also the path of its public award page. */
  generatedAwardId: string
  recipientName: string
  recipientUei: string | null
  description: string | null
  value: number | null
  awardDate: Date | null
  endDate: Date | null
  naicsCode: string | null
  placeOfPerformance: string | null
  agencyId: string | null
  awardingAgency: string | null
  awardingSubAgency: string | null
  atoRelevanceScore: number
}

export type SaveOutcome = MatchVerdict | 'conflict'

export async function loadRecipientProfile(entityId: string): Promise<RecipientProfile> {
  const entity = await prisma.entity.findUniqueOrThrow({
    where: { id: entityId },
    select: { name: true, verifiedUeis: { select: { uei: true } } },
  })
  const alias = findAlias(entity.name)
  return {
    name: entity.name,
    aliases: alias ? [alias.canonical, ...(alias.usaspending ?? []), ...(alias.sam ?? [])] : [],
    ueis: entity.verifiedUeis.map((u) => u.uei),
  }
}

export interface ReviewItem {
  kind: 'NAME_ONLY' | 'OWNERSHIP_CONFLICT' | 'SAM_RECORD'
  entityId: string
  recipientName: string
  recipientUei: string | null
  details?: Record<string, unknown>
}

/** One row per question, not per award; a settled question is never reopened. */
export async function queueReview(item: ReviewItem): Promise<void> {
  const key = {
    kind: item.kind,
    entityId: item.entityId,
    recipientUei: normalizeUei(item.recipientUei),
    recipientName: item.recipientName,
  }
  await prisma.awardMatchReview.upsert({
    where: { kind_entityId_recipientUei_recipientName: key },
    create: { ...key, details: JSON.stringify(item.details ?? {}) },
    update: { lastSeenAt: new Date() },
  })
}

export async function saveAward(
  entityId: string,
  award: AwardRow,
  profile?: RecipientProfile
): Promise<SaveOutcome> {
  const match = matchRecipient(profile ?? (await loadRecipientProfile(entityId)), award)
  if (match.result === 'reject') return 'reject'
  if (match.result === 'probable') {
    await queueReview({ kind: 'NAME_ONLY', entityId, recipientName: award.recipientName, recipientUei: award.recipientUei, details: { basis: match.basis, exampleAward: award.generatedAwardId } })
    return 'probable'
  }

  const uei = normalizeUei(award.recipientUei)
  const awardId = `FED-USA-${award.generatedAwardId}`
  const legacyId = `FED-USA-${award.piid}`
  const existing =
    (await prisma.contract.findUnique({ where: { awardId } })) ??
    // Rows saved before Phase 1 are keyed on the contract number and unmatched.
    (await prisma.contract.findFirst({ where: { awardId: legacyId, matchBasis: null } }))

  if (existing?.matchBasis && existing.entityId !== entityId) {
    await queueReview({ kind: 'OWNERSHIP_CONFLICT', entityId, recipientName: award.recipientName, recipientUei: uei, details: { awardId, currentEntityId: existing.entityId } })
    return 'conflict'
  }

  const contract = {
    awardId,
    entityId,
    agencyId: award.agencyId,
    description: award.description,
    value: award.value,
    awardDate: award.awardDate,
    endDate: award.endDate,
    naicsCode: award.naicsCode,
    placeOfPerformance: award.placeOfPerformance,
    recipientName: award.recipientName,
    recipientUei: uei,
    matchBasis: match.basis,
    sources: JSON.stringify([{
      url: `https://www.usaspending.gov/award/${award.generatedAwardId}`,
      title: `Federal Contract: ${(award.description || award.piid).slice(0, 80)}`,
      domain: 'usaspending.gov',
    }]),
  }
  const federal = {
    awardId,
    entityId,
    recipientName: award.recipientName,
    recipientUei: uei,
    awardingAgency: award.awardingAgency,
    awardingSubAgency: award.awardingSubAgency,
    awardAmount: award.value,
    description: award.description,
    startDate: award.awardDate,
    endDate: award.endDate,
    naicsCode: award.naicsCode,
    atoRelevanceScore: award.atoRelevanceScore,
    lastSynced: new Date(),
  }
  const existingFed =
    (await prisma.federalContract.findUnique({ where: { awardId }, select: { id: true } })) ??
    (await prisma.federalContract.findFirst({ where: { awardId: legacyId, recipientUei: uei }, select: { id: true } }))

  await prisma.$transaction([
    existing
      ? prisma.contract.update({ where: { id: existing.id }, data: contract })
      : prisma.contract.create({ data: contract }),
    existingFed
      ? prisma.federalContract.update({ where: { id: existingFed.id }, data: federal })
      : prisma.federalContract.create({ data: federal }),
  ])
  return 'confirmed'
}
