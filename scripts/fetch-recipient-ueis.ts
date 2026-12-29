import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { CURATED_RECIPIENTS } from '../lib/curated/recipients'
import { legalNameKey } from '../lib/match/recipient'

/**
 * Expand lib/curated/recipients.ts into lib/curated/recipient-ueis.json.
 *
 *   npm run fetch:recipients
 *
 * Reads USAspending and writes one local file for review. No database. Several
 * minutes from scratch; responses are kept in .backfill/ for a week, so a run cut
 * short by a rate limit resumes when run again.
 *
 * USAspending lists every subsidiary a parent ever had, with the last 12 months'
 * dollars. Those with no contracts since 2007 are ignored. One with recent dollars is current. One without is accepted only if
 * it never had a parent outside this vendor; companies that were sold are left
 * out and printed, largest first, so a reviewed name can be added.
 * A reviewed legal name settles any of these.
 * A UEI two vendors claim equally is given to neither and reported.
 */

const API = 'https://api.usaspending.gov/api/v2'
interface Listed { id: string; uei: string | null; name: string; recipient_level: string }
interface Child { recipient_id: string; uei: string | null; name: string; amount: number }
interface Claim { slug: string; uei: string; name: string; rank: number; parentUei: string | null; how: string }

/** Had this vendor and someone else as parent. */
const maybe: { slug: string; uei: string; name: string; dollars: number }[] = []

const CACHE = '.backfill/recipient-cache.json'
const WEEK = 7 * 864e5
const cache: Record<string, { at: number; data: unknown }> = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {}
const saveCache = () => { mkdirSync('.backfill', { recursive: true }); writeFileSync(CACHE, JSON.stringify(cache)) }

let active = 0
const waiting: (() => void)[] = []
/** At most 5 requests at a time, two retries. */
async function call<T>(path: string, body?: unknown): Promise<T> {
  const key = path + JSON.stringify(body ?? '')
  if (cache[key] && Date.now() - cache[key].at < WEEK) return cache[key].data as T
  if (active >= 5) await new Promise<void>((r) => waiting.push(r))
  active++
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(`${API}/${path}`, {
          ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(30_000),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as T
        cache[key] = { at: Date.now(), data }
        return data
      } catch (e) {
        if (attempt === 2) throw new Error(`${path}: ${e instanceof Error ? e.message : e}`)
        await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)))
      }
    }
  } finally {
    active--
    waiting.shift()?.()
  }
}

/** Search by name: searching this list for a UEI takes over 20 seconds. */
const list = (keyword: string) =>
  call<{ results: Listed[] }>('recipient/', { keyword, limit: 100, page: 1, order: 'desc', sort: 'amount', award_type: 'contracts' }).then((r) => r.results)

async function historicalChildren(parentId: string): Promise<Child[]> {
  const out: Child[] = []
  for (let page = 1; page <= 10; page++) {
    const r = await call<{ results: Child[]; page_metadata: { hasNext: boolean } }>('search/spending_by_category/recipient/', {
      filters: {
        recipient_id: parentId,
        award_type_codes: ['A', 'B', 'C', 'D'],
        time_period: [{ start_date: '2007-10-01', end_date: `${new Date().getFullYear() + 1}-09-30` }],
      },
      limit: 100,
      page,
    })
    out.push(...r.results)
    if (!r.page_metadata.hasNext) break
  }
  return out
}

async function claimsFor(slug: string): Promise<Claim[]> {
  const { parents = [], names = [], search = slug.replace(/-/g, ' ') } = CURATED_RECIPIENTS[slug]
  const claims: Claim[] = []
  const add = (uei: string | null, name: string, rank: number, how: string, parentUei: string | null = null) => {
    if (uei && !excluded.has(legalNameKey(name))) claims.push({ slug, uei, name, rank, how, parentUei })
  }
  const keys = new Set(names.map(legalNameKey))
  const excluded = new Set((CURATED_RECIPIENTS[slug].exclude ?? []).map(legalNameKey))
  await Promise.all(names.map(async (n) => {
    for (const r of await list(n)) if (keys.has(legalNameKey(r.name))) add(r.uei, r.name, 1, 'reviewed legal name')
  }))
  for (const [uei, name] of Object.entries(CURATED_RECIPIENTS[slug].also ?? {})) add(uei, name, 0, 'reviewed registrant')
  const own = new Set(parents)
  const listed = parents.length ? await list(search) : []
  await Promise.all(parents.map(async (parent) => {
    const record = listed.find((r) => r.uei === parent && r.recipient_level === 'P')
    if (!record) throw new Error(`${slug}: ${parent} is not a parent recipient in USAspending`)
    add(parent, record.name, 1, 'reviewed parent')
    const [current, past] = await Promise.all([call<Child[]>(`recipient/children/${parent}/`), historicalChildren(record.id)])
    const now = new Set(current.filter((c) => c.amount !== 0).map((c) => c.uei))
    for (const c of current) if (now.has(c.uei)) add(c.uei, c.name, 2, 'active subsidiary', parent)
    const dollars = new Map(past.map((c) => [c.uei, c.amount]))
    const inactive = new Map(past.filter((c) => c.uei && !now.has(c.uei)).map((c) => [c.uei!, c]))
    await Promise.all([...inactive.values()].map(async (c) => {
      const profile = await call<{ parents?: { parent_uei: string | null }[] }>(`recipient/${c.recipient_id}/?year=all`)
      const strangers = (profile.parents ?? []).filter((p) => p.parent_uei && p.parent_uei !== c.uei && !own.has(p.parent_uei))
      if (strangers.length === 0) add(c.uei, c.name, 3, 'inactive, no other parent', parent)
      else maybe.push({ slug, uei: c.uei!, name: c.name, dollars: dollars.get(c.uei) ?? 0 })
    }))
  }))
  console.error(`  ${slug}: ${claims.length} claims`)
  return claims
}

async function main() {
  const slugs = Object.keys(CURATED_RECIPIENTS)
  const failed: string[] = []
  const claims = (await Promise.all(slugs.map((s) => claimsFor(s).catch((e) => { failed.push(`${s}: ${e.message}`); return [] as Claim[] })))).flat()
  if (failed.length) throw new Error(`Nothing written. Failed:\n  ${failed.join('\n  ')}`)

  const namedBy = new Map(slugs.flatMap((s) => (CURATED_RECIPIENTS[s].names ?? []).map((n) => [legalNameKey(n), s] as const)))
  for (const c of claims) {
    const slug = namedBy.get(legalNameKey(c.name))
    if (slug && c.rank > 1) Object.assign(c, { slug, rank: 1, how: 'reviewed legal name' })
  }

  for (const m of maybe) {
    const slug = namedBy.get(legalNameKey(m.name))
    if (slug) claims.push({ slug, uei: m.uei, name: m.name, rank: 1, parentUei: null, how: 'reviewed legal name' })
  }

  const best = new Map<string, Claim[]>()
  for (const c of claims) {
    const held = best.get(c.uei)
    if (!held || c.rank < held[0].rank) best.set(c.uei, [c])
    else if (c.rank === held[0].rank && !held.some((h) => h.slug === c.slug)) held.push(c)
  }
  const out: Record<string, { uei: string; name: string; parentUei: string | null; how: string }[]> = {}
  const contested: string[] = []
  for (const [uei, held] of [...best].sort(([a], [b]) => a.localeCompare(b))) {
    if (held.length > 1) { contested.push(`${uei} ${held[0].name}: ${held.map((h) => h.slug).join(' / ')}`); continue }
    const { slug, name, parentUei, how } = held[0]
    ;(out[slug] ??= []).push({ uei, name, parentUei, how })
  }
  const sorted = Object.fromEntries(slugs.filter((s) => out[s]).map((s) => [s, out[s]]))
  writeFileSync('lib/curated/recipient-ueis.json', JSON.stringify({ fetchedAt: new Date().toISOString().slice(0, 10), vendors: sorted }, null, 1) + '\n')
  for (const s of slugs) console.log(`${s}: ${out[s]?.length ?? 0}`)
  console.log(`\nContested, given to nobody: ${contested.length}`)
  for (const c of contested) console.log(`  ${c}`)
  const left = maybe.filter((m) => !best.has(m.uei)).sort((a, b) => b.dollars - a.dollars)
  console.log(`\nChanged hands, left out: ${left.length}`)
  for (const m of left.slice(0, 60)) console.log(`  $${(m.dollars / 1e9).toFixed(2)}B ${m.name} (${m.uei}) once under ${m.slug}`)
}

setInterval(saveCache, 10_000).unref()
main().catch((e) => { console.error(e.message); process.exitCode = 1 }).finally(saveCache)
