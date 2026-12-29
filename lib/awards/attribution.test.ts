import { beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '@/lib/db'
import { saveAward, type AwardRow } from './attribution'

const row = (over: Partial<AwardRow> = {}): AwardRow => ({
  piid: 'N0001917C0001',
  generatedAwardId: 'CONT_AWD_N0001917C0001_9700_-NONE-_-NONE-',
  recipientName: 'LOCKHEED MARTIN CORPORATION',
  recipientUei: 'G4KDGE4JFFK7',
  description: 'F-35', value: 100, awardDate: null, endDate: null, naicsCode: null,
  placeOfPerformance: null, agencyId: null, awardingAgency: 'Department of Defense',
  awardingSubAgency: 'Department of the Navy', atoRelevanceScore: 0,
  ...over,
})
let owner = '', rival = ''

beforeEach(async () => {
  for (const t of ['awardMatchReview', 'entityUei', 'contract', 'federalContract'] as const) await (prisma[t] as { deleteMany: () => Promise<unknown> }).deleteMany()
  await prisma.entity.deleteMany({ where: { slug: { in: ['attr-owner', 'attr-rival'] } } })
  owner = (await prisma.entity.create({ data: { name: 'Lockheed Martin', slug: 'attr-owner', type: 'DEFENSE_PRIME' } })).id
  rival = (await prisma.entity.create({ data: { name: 'Lockheed Martin Ventures', slug: 'attr-rival', type: 'INVESTOR' } })).id
  await prisma.entityUei.create({ data: { entityId: owner, uei: 'G4KDGE4JFFK7', legalName: 'LOCKHEED MARTIN CORPORATION', relation: 'SUBSIDIARY', source: 'test' } })
})
const ownerOf = async () => (await prisma.contract.findFirstOrThrow()).entityId

describe('saveAward', () => {
  it('stores the match basis, recipient and a link that uses the unique award id', async () => {
    expect(await saveAward(owner, row())).toBe('confirmed')
    const c = await prisma.contract.findFirstOrThrow()
    expect(c).toMatchObject({ entityId: owner, matchBasis: 'UEI', recipientUei: 'G4KDGE4JFFK7' })
    expect(c.sources).toContain('usaspending.gov/award/CONT_AWD_N0001917C0001_9700_-NONE-_-NONE-')
  })

  it('does not let a second vendor steal a confirmed contract', async () => {
    await saveAward(owner, row())
    expect(await saveAward(rival, row())).toBe('reject')
    expect(await ownerOf()).toBe(owner)
    expect(await prisma.contract.count()).toBe(1)
  })

  it('queues a claim on a confirmed contract even when the claimant has the UEI', async () => {
    await saveAward(owner, row())
    await prisma.entityUei.updateMany({ data: { entityId: rival } })
    expect(await saveAward(rival, row())).toBe('conflict')
    expect(await ownerOf()).toBe(owner)
    expect(await prisma.awardMatchReview.count({ where: { kind: 'OWNERSHIP_CONFLICT' } })).toBe(1)
  })

  it('takes an unverified legacy row from the wrong vendor, without duplicating it', async () => {
    await prisma.contract.create({ data: { awardId: 'FED-USA-N0001917C0001', entityId: rival } })
    await prisma.federalContract.create({ data: { awardId: 'FED-USA-N0001917C0001', entityId: rival, recipientName: 'LOCKHEED MARTIN CORPORATION', recipientUei: 'G4KDGE4JFFK7' } })
    expect(await saveAward(owner, row())).toBe('confirmed')
    expect(await ownerOf()).toBe(owner)
    expect(await prisma.contract.count()).toBe(1)
    expect((await prisma.federalContract.findFirstOrThrow()).entityId).toBe(owner)
  })

  it('keeps two awards that share a contract number', async () => {
    await saveAward(owner, row({ piid: '0001', generatedAwardId: 'CONT_AWD_0001_9700_A_9700' }))
    await saveAward(owner, row({ piid: '0001', generatedAwardId: 'CONT_AWD_0001_9700_B_9700' }))
    expect(await prisma.contract.count()).toBe(2)
  })

  it('queues an exact-name match instead of publishing it', async () => {
    await prisma.entityUei.deleteMany()
    expect(await saveAward(owner, row({ recipientName: 'LOCKHEED MARTIN CORP' }))).toBe('probable')
    expect(await prisma.contract.count()).toBe(0)
    const r = await prisma.awardMatchReview.findFirstOrThrow()
    expect(r).toMatchObject({ kind: 'NAME_ONLY', entityId: owner, recipientUei: 'G4KDGE4JFFK7', recordCount: 1 })
  })

  it('counts repeats of the same question once', async () => {
    await prisma.entityUei.deleteMany()
    await saveAward(owner, row()); await saveAward(owner, row({ generatedAwardId: 'CONT_AWD_X', piid: 'X' }))
    expect(await prisma.awardMatchReview.count()).toBe(1)
  })
})
