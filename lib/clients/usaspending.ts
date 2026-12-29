/**
 * USAspending.gov client — the free, live source of federal award data.
 *
 * Wraps POST /api/v2/search/spending_by_award/ (the same endpoint the seed-sbir
 * and seed-federal-contracts routes already use) behind a typed, retrying,
 * cached interface. Powers:
 *   - federal contract history per vendor
 *   - "which agencies a vendor supports" ($ + award count) — the past-
 *     performance proxy central to the vendor dossier.
 */

import { awardSearchEndDate } from '@/lib/awards/window'
import { fetchJson } from '@/lib/http/fetch-with-retry'

const AWARD_SEARCH_URL =
  'https://api.usaspending.gov/api/v2/search/spending_by_award/'

// Contract award types (A/B/C/D) — excludes grants, loans, IDVs.
export const CONTRACT_AWARD_TYPES = ['A', 'B', 'C', 'D'] as const

export interface UsaSpendingAward {
  'Award ID': string
  /** Unique across all awards; 'Award ID' (the contract number) is not. */
  generated_internal_id: string
  'Recipient Name': string
  'Recipient UEI'?: string
  'Award Amount': number
  'Awarding Agency': string
  'Awarding Sub Agency': string
  'Start Date': string
  'End Date': string
  'Description': string
  'Award Type': string
  'NAICS Code'?: string
  'naics_code'?: string
  'Place of Performance State Code'?: string
  'Place of Performance Country Code'?: string
}

const DEFAULT_FIELDS = [
  'Award ID', 'Recipient Name', 'Recipient UEI', 'Award Amount',
  'Awarding Agency', 'Awarding Sub Agency',
  'Start Date', 'End Date', 'Description', 'Award Type',
  'NAICS Code',
  'Place of Performance State Code', 'Place of Performance Country Code',
]

export interface AwardSearchOptions {
  /**
   * Matched against recipient_search_text. Names match PARTIAL text ("Ring"
   * finds "Engineering"), so check results with matchRecipient. UEIs are exact.
   */
  recipient: string | string[]
  /** Optional keyword filter (e.g. ['SBIR'] / ['STTR']). */
  keywords?: string[]
  /** Minimum award amount filter. */
  minAmount?: number
  /** Award type codes (default contracts A–D). */
  awardTypeCodes?: readonly string[]
  /** Inclusive time window. */
  timePeriod?: { start_date: string; end_date: string }
  page?: number
  limit?: number
  fields?: string[]
}

interface AwardSearchResponse {
  results?: UsaSpendingAward[]
  page_metadata?: { hasNext?: boolean; page?: number }
}

/** Single page of recipient award search. */
export async function searchAwardsByRecipient(
  opts: AwardSearchOptions
): Promise<{ results: UsaSpendingAward[]; hasNext: boolean }> {
  const body = {
    filters: {
      ...(opts.keywords?.length ? { keywords: opts.keywords } : {}),
      recipient_search_text: [opts.recipient].flat(),
      time_period: [
        opts.timePeriod ?? { start_date: '2007-10-01', end_date: awardSearchEndDate() },
      ],
      award_type_codes: [...(opts.awardTypeCodes ?? CONTRACT_AWARD_TYPES)],
      ...(opts.minAmount ? { award_amounts: [{ lower_bound: opts.minAmount }] } : {}),
    },
    fields: opts.fields ?? DEFAULT_FIELDS,
    limit: opts.limit ?? 100,
    page: opts.page ?? 1,
    sort: 'Award Amount',
    order: 'desc',
  }

  const data = await fetchJson<AwardSearchResponse>(
    AWARD_SEARCH_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    { label: `usaspending ${[opts.recipient].flat()[0]} p${opts.page ?? 1}`, cacheTtlMs: 60_000 }
  )

  return {
    results: data.results ?? [],
    hasNext: data.page_metadata?.hasNext ?? false,
  }
}

/**
 * Collect awards for a recipient across multiple pages, de-duplicated on
 * generated_internal_id. `maxPages` bounds work to keep serverless invocations within
 * timeout budgets.
 */
export async function collectAwardsByRecipient(
  recipient: string | string[],
  opts: Omit<AwardSearchOptions, 'recipient' | 'page'> & { maxPages?: number } = {}
): Promise<UsaSpendingAward[]> {
  const { maxPages = 5, ...searchOpts } = opts
  const seen = new Set<string>()
  const out: UsaSpendingAward[] = []

  for (let page = 1; page <= maxPages; page++) {
    const { results, hasNext } = await searchAwardsByRecipient({
      ...searchOpts,
      recipient,
      page,
    })
    for (const award of results) {
      const id = award.generated_internal_id
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push(award)
    }
    if (!hasNext) break
  }
  return out
}

export interface AgencyBreakdownRow {
  agency: string
  /** Null when only dollars are known: the totals endpoint returns no counts. */
  awardCount: number | null
  totalObligated: number
}

/** What a vendor total means, for labels. Contracts only: no grants or IDVs. */
export const OBLIGATIONS_LABEL = 'Contract obligations'
export const OBLIGATIONS_START = '2007-10-01'

const CATEGORY_URL = 'https://api.usaspending.gov/api/v2/search/spending_by_category'

/** UEIs per request. USAspending answers 503 somewhere between 20 and 35. */
export const UEI_CHUNK = 20

async function spendingBy<T>(category: string, filters: Record<string, unknown>, label: string): Promise<T[]> {
  const out: T[] = []
  for (let page = 1; ; page++) {
    const data = await fetchJson<{ results?: T[]; page_metadata?: { hasNext?: boolean } }>(
      `${CATEGORY_URL}/${category}/`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filters: {
            ...filters,
            award_type_codes: [...CONTRACT_AWARD_TYPES],
            time_period: [{ start_date: OBLIGATIONS_START, end_date: awardSearchEndDate() }],
          },
          limit: 100,
          page,
        }),
      },
      { label: `usaspending ${category} ${label} p${page}`, cacheTtlMs: 60_000 }
    )
    out.push(...(data.results ?? []))
    if (!data.page_metadata?.hasNext) return out
  }
}

/**
 * Obligations by awarding sub-agency for a set of UEIs, summed by USAspending
 * over every transaction. Adding up a page of awards instead understates any
 * vendor with more awards than the page holds.
 *
 * Two steps, because a search for a parent's UEI also returns its subsidiaries:
 * asking for totals by UEI directly counted Lockheed Martin twice. So find each
 * registrant, keep the ones asked for, then read each one's exact totals.
 */
export async function getObligationsByAgency(
  ueis: string[]
): Promise<{ agencies: AgencyBreakdownRow[]; totalObligated: number }> {
  const wanted = new Set(ueis)
  const registrants = new Set<string>()
  for (let i = 0; i < ueis.length; i += UEI_CHUNK) {
    const rows = await spendingBy<{ uei: string | null; recipient_id: string | null; amount: number }>(
      'recipient', { recipient_search_text: ueis.slice(i, i + UEI_CHUNK) }, ueis[i])
    for (const r of rows) if (r.uei && r.recipient_id && wanted.has(r.uei) && r.amount) registrants.add(r.recipient_id)
  }

  const byAgency = new Map<string, number>()
  const queue = [...registrants]
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let id = queue.pop(); id; id = queue.pop()) {
      for (const r of await spendingBy<{ name: string; amount: number }>('awarding_subagency', { recipient_id: id }, id))
        byAgency.set(r.name, (byAgency.get(r.name) ?? 0) + r.amount)
    }
  }))
  const agencies = [...byAgency]
    .map(([agency, totalObligated]) => ({ agency, awardCount: null, totalObligated }))
    .sort((a, b) => b.totalObligated - a.totalObligated)
  return { agencies, totalObligated: agencies.reduce((sum, a) => sum + a.totalObligated, 0) }
}

/** Normalize the NAICS field (the API returns it under two spellings). */
export function awardNaics(award: UsaSpendingAward): string | null {
  return award['NAICS Code'] || award['naics_code'] || null
}
