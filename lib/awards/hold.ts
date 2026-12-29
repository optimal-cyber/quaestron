/**
 * The hold on federal award data.
 *
 * Awards were attributed to vendors by substring search on the recipient name,
 * so "Ring" collected Honeywell and Sandia contracts. Until attribution is
 * rebuilt, two independent switches apply:
 *
 *   awardIngestEnabled()  may anything WRITE awards? Env flag, off by default.
 *   awardsVerified()      may anything SHOW awards? No, for every vendor.
 *
 * Client-safe: no database access here.
 */

export const AWARDS_UNDER_REVIEW = 'Award history under review'

/** Alert rules that only ever fire on newly ingested awards. */
export const AWARD_ALERT_RULE_TYPES: readonly string[] = ['NEW_CONTRACT', 'NEW_SBIR_AWARD']

/** True only for the exact string "true"; unset, "1" and "TRUE" all stay off. */
export function awardIngestEnabled(): boolean {
  return process.env.AWARD_INGEST_ENABLED === 'true'
}

/**
 * Has this vendor's award history been checked? With no argument, asks about
 * the whole corpus, for totals that span vendors.
 *
 * False for everyone until recipient matching ships. Callers must then return
 * null (never 0) and set `awardsUnderReview`.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function awardsVerified(entityId?: string): boolean {
  return false
}

/** Prisma filter for funding rounds that were not derived from award rows. */
export const NON_GOVERNMENT_ROUNDS = {
  // `not` alone would also drop rows whose source is NULL.
  OR: [{ source: null }, { source: { not: 'government' } }],
}

/** Blanks the award totals cached on an Entity row before it leaves the server. */
export function withoutUnverifiedAwards<T extends { id: string }>(entity: T) {
  if (awardsVerified(entity.id)) return { ...entity, awardsUnderReview: false }
  return {
    ...entity,
    totalFederalObligated: null,
    primaryAgency: null,
    agencyBreakdown: null,
    awardsUnderReview: true,
  }
}

/** A dollar figure for display. Unknown reads as a dash, never as $0. */
export function obligatedLabel(value: number | null | undefined, underReview: boolean): string {
  if (underReview) return AWARDS_UNDER_REVIEW
  if (value === null || value === undefined) return '—'
  if (value >= 1e9) return `$${(value / 1e9).toFixed(1)}B`
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`
  if (value >= 1e3) return `$${(value / 1e3).toFixed(0)}K`
  return `$${value.toFixed(0)}`
}
