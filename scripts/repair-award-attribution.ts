import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createClient, type InStatement, type InValue } from '@libsql/client'
import { ALIAS_REGISTRY, findAlias } from '../lib/match/aliases'
import { matchRecipient, type RecipientProfile } from '../lib/match/recipient'
import { getObligationsByAgency } from '../lib/clients/usaspending'
import { CURATED_VENDORS } from '../lib/curated/vendors'
import families from '../lib/curated/recipient-ueis.json'

/**
 * Re-file every stored award under the vendor that actually received it.
 *
 *   npm run repair:awards                          # dry run (default)
 *   npm run repair:awards -- --apply
 *   npm run repair:awards -- --revert <snapshot>
 *
 *   1. add the vendors in lib/curated/vendors.ts
 *   2. record the verified UEIs in lib/curated/recipient-ueis.json
 *   3. move each award to the vendor owning its recipient UEI; take the rest off
 *      vendors into AwardQuarantine (exact-name matches also go to review)
 *   4. rebuild totals, agency breakdown, government funding rows and the
 *      EXPIRING_AUTH flag
 *
 * Needs `npm run migrate:turso:attribution -- --apply` first. Re-runnable: rows
 * already matched are skipped, so a run cut short can simply be run again.
 * Targets TURSO_DATABASE_URL when set (production), else file:dev.db.
 */

const url = process.env.TURSO_DATABASE_URL || 'file:dev.db'
const authToken = process.env.TURSO_AUTH_TOKEN
const client = createClient({ url, ...(authToken ? { authToken } : {}) })
const args = process.argv.slice(2)
const apply = args.includes('--apply')

type Row = Record<string, InValue>
interface Snapshot {
  takenAt: string
  contracts: { id: string; entityId: string }[]
  quarantined: Row[]
  federal: { id: string; entityId: string | null }[]
  entities: Row[]
  fundingRounds: Row[]
  created: { entities: string[]; ueis: string[]; sam: string[]; reviews: string[]; fundingRounds: string[] }
}

const isoNow = () => new Date().toISOString().replace('Z', '+00:00')
const money = (n: number) => `$${(n / 1e9).toFixed(2)}B`
const all = async (sql: string, a: InValue[] = []) => (await client.execute({ sql, args: a })).rows as unknown as Row[]
const insert = (table: string, row: Row): InStatement => {
  const cols = Object.keys(row)
  return {
    sql: `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    args: cols.map((c) => row[c]),
  }
}

/** Page by rowid: one 50,000-row result is too large for a single response. */
async function readAll(table: string, columns: string): Promise<Row[]> {
  const out: Row[] = []
  for (let last = 0; ; ) {
    const page = await all(`SELECT rowid AS _r, ${columns} FROM "${table}" WHERE rowid > ? ORDER BY rowid LIMIT 5000`, [last])
    if (page.length === 0) return out
    last = Number(page[page.length - 1]._r)
    for (const row of page) { delete row._r; out.push(row) }
  }
}

/** Related statements travel together, so a contract is never deleted unsaved. */
async function write(groups: InStatement[][]) {
  let batch: InStatement[] = []
  for (const g of groups) {
    batch.push(...g)
    if (batch.length >= 400) { await client.batch(batch, 'write'); batch = [] }
  }
  if (batch.length) await client.batch(batch, 'write')
}

async function revert(path: string | undefined) {
  if (!path || !existsSync(path)) throw new Error('Usage: --revert <path to .backfill/awards-*.json>')
  const s = JSON.parse(readFileSync(path, 'utf8')) as Snapshot
  const update = (table: string, { id, ...rest }: Row): InStatement[] => [{
    sql: `UPDATE "${table}" SET ${Object.keys(rest).map((c) => `"${c}" = ?`).join(', ')} WHERE id = ?`,
    args: [...Object.values(rest), id],
  }]
  const del = (table: string, ids: string[]) => ids.map((id): InStatement[] => [{ sql: `DELETE FROM "${table}" WHERE id = ?`, args: [id] }])
  await write([
    ...s.contracts.map((c) => update('Contract', { ...c, recipientName: null, recipientUei: null, matchBasis: null })),
    ...s.quarantined.map((r) => [
      { sql: `INSERT OR IGNORE INTO "Contract" (${Object.keys(r).map((c) => `"${c}"`).join(',')}) VALUES (${Object.keys(r).map(() => '?').join(',')})`, args: Object.values(r) },
      { sql: 'DELETE FROM "AwardQuarantine" WHERE id = ?', args: [r.id] },
    ]),
    ...s.federal.map((f) => update('FederalContract', f)),
    ...s.entities.map((e) => update('Entity', e)),
    ...del('FundingRound', s.created.fundingRounds),
    ...s.fundingRounds.map((r) => [{ ...(insert('FundingRound', r) as { sql: string; args: InValue[] }), sql: (insert('FundingRound', r) as { sql: string }).sql.replace('INSERT', 'INSERT OR IGNORE') }]),
    ...del('AwardMatchReview', s.created.reviews),
    ...del('SamRegistration', s.created.sam),
    ...del('EntityUei', s.created.ueis),
    ...del('Entity', s.created.entities),
  ])
  console.log(`Reverted ${s.contracts.length} contracts, restored ${s.quarantined.length}.`)
}

async function main() {
  console.log(`Target: ${url.startsWith('file:') ? url : 'REMOTE (production)'}`)
  if (args.includes('--revert')) return revert(args[args.indexOf('--revert') + 1])

  const now = isoNow()
  const [entities, contracts, federal, fedramp, dod, funding, existingUeis, countryUs] = await Promise.all([
    all('SELECT id, slug, name, uei, riskFlags, agencyBreakdown, primaryAgency, totalFederalObligated FROM Entity'),
    readAll('Contract', '*'),
    readAll('FederalContract', 'id, awardId, entityId, recipientName, recipientUei, awardAmount'),
    all('SELECT entityId, expirationDate AS d FROM FedrampAuthorization WHERE entityId IS NOT NULL'),
    all(`SELECT entityId, paExpiration AS d FROM DodProvisionalAuth WHERE entityId IS NOT NULL AND source <> 'withdrawn-pending-review'`),
    all(`SELECT * FROM FundingRound WHERE source = 'government'`),
    all('SELECT entityId, uei FROM EntityUei'),
    all(`SELECT id FROM Country WHERE alpha2 = 'US'`),
  ])
  const snap: Snapshot = {
    takenAt: now, contracts: [], quarantined: [], federal: [], entities: [], fundingRounds: [],
    created: { entities: [], ueis: [], sam: [], reviews: [], fundingRounds: [] },
  }
  const setup: InStatement[][] = []
  const work: InStatement[][] = []

  // ── 1. Vendors ──
  const bySlug = new Map(entities.map((e) => [String(e.slug), e]))
  const before = new Map(entities.map((e) => [String(e.id), { n: 0, sum: 0 }]))
  const owned = existingUeis.map((u) => ({ uei: String(u.uei), entityId: String(u.entityId) }))
  const owner = new Map(owned.map((u) => [u.uei, u.entityId]))
  const addUei = (entityId: string, uei: string, legalName: string, relation: string, parentUei: string | null, source: string) => {
    const held = owner.get(uei)
    if (held) {
      if (held !== entityId) console.log(`  ! ${uei} ${legalName} already belongs to another vendor; left there`)
      return
    }
    const id = randomUUID()
    owner.set(uei, entityId)
    snap.created.ueis.push(id)
    setup.push([insert('EntityUei', { id, entityId, uei, legalName, relation, parentUei, source, verifiedAt: now, createdAt: now })])
  }
  for (const v of CURATED_VENDORS) {
    let entity = bySlug.get(v.slug)
    const twin = v.uei && entities.find((e) => e.uei === v.uei && e.slug !== v.slug)
    if (twin) throw new Error(`${v.name}: UEI ${v.uei} is already on "${twin.name}"`)
    if (!entity) {
      const id = randomUUID()
      entity = { id, slug: v.slug, name: v.name, uei: v.uei ?? null, riskFlags: '[]', agencyBreakdown: null, primaryAgency: null, totalFederalObligated: null }
      entities.push(entity)
      bySlug.set(v.slug, entity)
      before.set(id, { n: 0, sum: 0 })
      snap.created.entities.push(id)
      console.log(`  + vendor ${v.name}`)
      setup.push([insert('Entity', {
        id, name: v.name, slug: v.slug, type: v.type, description: v.description, headquartersCity: v.city,
        headquartersCountryId: countryUs[0]?.id ?? null, website: v.website, uei: v.uei ?? null, cageCode: v.cageCode ?? null,
        sources: JSON.stringify(v.sources), externalId: `curated:${v.slug}`, createdAt: now, updatedAt: now,
      })])
      if (v.sam && v.uei) {
        const samId = randomUUID()
        const readOn = `${v.sam.readOn}T00:00:00.000+00:00`
        snap.created.sam.push(samId)
        setup.push([insert('SamRegistration', {
          id: samId, uei: v.uei, entityName: v.sam.legalName, cageCode: v.cageCode ?? null, activeStatus: v.sam.status,
          expirationDate: `${v.sam.expires}T00:00:00.000+00:00`, entityId: id, lastSynced: readOn, createdAt: now, updatedAt: now,
        })])
      }
    }
    if (v.uei) addUei(String(entity.id), v.uei, v.sam?.legalName ?? v.name, 'SELF', null, 'SAM.gov registration')
  }

  // ── 2. Verified UEIs ──
  for (const [slug, list] of Object.entries(families.vendors)) {
    const entity = bySlug.get(slug)
    if (!entity) { console.log(`  ! no vendor with slug ${slug}`); continue }
    for (const u of list) addUei(String(entity.id), u.uei, u.name, u.parentUei ? 'SUBSIDIARY' : 'SELF', u.parentUei, `USAspending, ${families.fetchedAt}: ${u.how}`)
  }
  const ueisOf = new Map<string, string[]>()
  for (const [uei, id] of owner) ueisOf.set(id, [...(ueisOf.get(id) ?? []), uei])

  // ── 3. Awards ──
  const profiles = new Map<string, RecipientProfile>()
  const profile = (id: string, name: string) => {
    let p = profiles.get(id)
    if (!p) {
      const alias = findAlias(name) ?? ALIAS_REGISTRY.get(name)
      p = { name, aliases: alias ? [alias.canonical, ...(alias.usaspending ?? []), ...(alias.sam ?? [])] : [], ueis: ueisOf.get(id) ?? [] }
      profiles.set(id, p)
    }
    return p
  }
  const nameOf = new Map(entities.map((e) => [String(e.id), String(e.name)]))
  const fedByAward = new Map(federal.map((f) => [String(f.awardId), f]))
  const contractIds = new Set(contracts.map((c) => String(c.awardId)))
  const tally: Record<string, { n: number; sum: number }> = {}
  const count = (k: string, v: InValue) => { (tally[k] ??= { n: 0, sum: 0 }).n++; tally[k].sum += Number(v) || 0 }
  const reviews = new Map<string, Row>()
  const after = new Map<string, { n: number; sum: number }>()
  const keep = (id: string, v: InValue) => { const a = after.get(id) ?? { n: 0, sum: 0 }; a.n++; a.sum += Number(v) || 0; after.set(id, a) }

  for (const c of contracts) {
    const entityId = String(c.entityId)
    const awardId = String(c.awardId ?? '')
    const b = before.get(entityId)
    if (b) { b.n++; b.sum += Number(c.value) || 0 }
    if (c.matchBasis) { keep(entityId, c.value); continue }

    const fed = fedByAward.get(awardId) ?? fedByAward.get(`FED-USA-${awardId}`)
    const recipient = { recipientName: (fed?.recipientName ?? null) as string | null, recipientUei: (fed?.recipientUei ?? null) as string | null }
    const to = recipient.recipientUei ? owner.get(recipient.recipientUei) : undefined
    const duplicate = !awardId.startsWith('FED-USA-') && contractIds.has(`FED-USA-${awardId}`)

    if (to && !duplicate) {
      count(to === entityId ? 'kept: UEI confirmed' : 'moved to the right vendor', c.value)
      keep(to, c.value)
      snap.contracts.push({ id: String(c.id), entityId })
      work.push([{
        sql: 'UPDATE Contract SET entityId = ?, recipientName = ?, recipientUei = ?, matchBasis = ? WHERE id = ?',
        args: [to, recipient.recipientName, recipient.recipientUei, 'UEI', c.id],
      }])
      continue
    }

    let reason = 'WRONG_RECIPIENT'
    if (duplicate) reason = 'DUPLICATE'
    else if (!recipient.recipientName) reason = 'NO_RECIPIENT'
    else if (matchRecipient(profile(entityId, nameOf.get(entityId) ?? ''), recipient).result === 'probable') {
      reason = 'NAME_ONLY'
      const key = `${entityId}|${recipient.recipientUei ?? ''}|${recipient.recipientName}`
      const r = reviews.get(key)
      if (r) { r.recordCount = Number(r.recordCount) + 1; r.totalValue = Number(r.totalValue) + (Number(c.value) || 0) }
      else reviews.set(key, {
        id: randomUUID(), kind: 'NAME_ONLY', entityId, recipientName: recipient.recipientName, recipientUei: recipient.recipientUei ?? '',
        recordCount: 1, totalValue: Number(c.value) || 0, details: JSON.stringify({ exampleAward: awardId }), status: 'PENDING',
        lastSeenAt: now, createdAt: now, updatedAt: now,
      })
    }
    count(`quarantined: ${reason}${c.sbirProgram ? ' (SBIR)' : ''}`, c.value)
    snap.quarantined.push(c)
    work.push([
      insert('AwardQuarantine', { id: c.id, awardId: c.awardId, previousEntityId: entityId, ...recipient, reason, row: JSON.stringify(c), createdAt: now }),
      { sql: 'DELETE FROM Contract WHERE id = ?', args: [c.id] },
    ])
  }
  for (const f of federal) {
    const to = (f.recipientUei && owner.get(String(f.recipientUei))) || null
    if (to === f.entityId) continue
    snap.federal.push({ id: String(f.id), entityId: f.entityId as string | null })
    work.push([{ sql: 'UPDATE FederalContract SET entityId = ? WHERE id = ?', args: [to, f.id] }])
  }
  const known = new Set((await all('SELECT kind, entityId, recipientUei, recipientName FROM AwardMatchReview')).map((r) => `${r.entityId}|${r.recipientUei}|${r.recipientName}`))
  for (const [key, r] of reviews) {
    if (known.has(key)) continue
    snap.created.reviews.push(String(r.id))
    work.push([insert('AwardMatchReview', r)])
  }

  // ── 4. Derived fields ──
  console.log(`  reading totals for ${ueisOf.size} vendors from USAspending...`)
  const totals = new Map<string, Awaited<ReturnType<typeof getObligationsByAgency>>>()
  const queue = [...ueisOf]
  // Minutes of requests, so keep today's answers: a dry run then --apply, or a
  // rerun after a rate limit, should not start over.
  const cachePath = `.backfill/award-totals-${now.slice(0, 10)}.json`
  const cache: Record<string, Awaited<ReturnType<typeof getObligationsByAgency>>> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {}
  mkdirSync('.backfill', { recursive: true })
  await Promise.all(Array.from({ length: 2 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const key = [...next[1]].sort().join()
      if (!cache[key]) {
        cache[key] = await getObligationsByAgency(next[1])
        writeFileSync(cachePath, JSON.stringify(cache))
      }
      totals.set(next[0], cache[key])
    }
  }))

  const in90 = Date.now() + 90 * 864e5
  const expiring = new Set([...fedramp, ...dod]
    .filter((a) => a.d && Date.parse(String(a.d)) >= Date.now() && Date.parse(String(a.d)) <= in90)
    .map((a) => String(a.entityId)))
  let flagsOff = 0, flagsOn = 0
  for (const e of entities) {
    const id = String(e.id)
    const t = totals.get(id)
    const flags = JSON.parse(String(e.riskFlags || '[]')) as string[]
    const next = flags.filter((f) => f !== 'EXPIRING_AUTH')
    if (expiring.has(id)) next.push('EXPIRING_AUTH')
    if (flags.includes('EXPIRING_AUTH') && !expiring.has(id)) flagsOff++
    if (!flags.includes('EXPIRING_AUTH') && expiring.has(id)) flagsOn++
    const want: Row = {
      riskFlags: [...next].sort().join() === [...flags].sort().join() ? e.riskFlags : JSON.stringify(next),
      agencyBreakdown: t?.agencies.length ? JSON.stringify(t.agencies.slice(0, 20)) : null,
      primaryAgency: t?.agencies[0]?.agency ?? null,
      totalFederalObligated: t ? t.totalObligated : null,
    }
    if (Object.keys(want).every((k) => want[k] === e[k])) continue
    if (!snap.created.entities.includes(id)) snap.entities.push({ id, riskFlags: e.riskFlags, agencyBreakdown: e.agencyBreakdown, primaryAgency: e.primaryAgency, totalFederalObligated: e.totalFederalObligated })
    work.push([{
      sql: 'UPDATE Entity SET riskFlags = ?, agencyBreakdown = ?, primaryAgency = ?, totalFederalObligated = ? WHERE id = ?',
      args: [want.riskFlags, want.agencyBreakdown, want.primaryAgency, want.totalFederalObligated, id],
    }])
  }
  const wanted = [...totals].filter(([, t]) => t.totalObligated > 0)
  const have = new Map(funding.map((r) => [`${r.entityId}|${r.roundType}`, r]))
  const correct = new Set<InValue>()
  for (const [entityId, t] of wanted) {
    const r = have.get(`${entityId}|GOVERNMENT_CONTRACT`)
    if (r && r.amount === t.totalObligated) { correct.add(r.id); continue }
    const id = randomUUID()
    snap.created.fundingRounds.push(id)
    work.push([insert('FundingRound', {
      id, entityId, roundType: 'GOVERNMENT_CONTRACT', roundName: 'Federal Contract Awards', amount: t.totalObligated, date: null,
      source: 'government', provider: 'usaspending.gov', createdAt: now,
      sources: JSON.stringify([{ url: 'https://www.usaspending.gov/', title: 'Federal contract obligations', domain: 'usaspending.gov' }]),
    })])
  }
  for (const r of funding) {
    if (correct.has(r.id)) continue
    snap.fundingRounds.push(r)
    work.push([{ sql: 'DELETE FROM FundingRound WHERE id = ?', args: [r.id] }])
  }

  // ── Report ──
  console.log('\nAwards')
  for (const [k, v] of Object.entries(tally).sort((a, b) => b[1].n - a[1].n)) console.log(`  ${k.padEnd(38)} ${String(v.n).padStart(6)}  ${money(v.sum).padStart(10)}`)
  console.log(`\nVendors added ${snap.created.entities.length} · UEIs recorded ${snap.created.ueis.length} · review questions ${snap.created.reviews.length}`)
  console.log(`Government funding rows: ${snap.fundingRounds.length} removed, ${snap.created.fundingRounds.length} added`)
  console.log(`EXPIRING_AUTH: ${flagsOff} vendors lose it, ${flagsOn} gain it`)
  const top = [...before].sort((a, b) => b[1].sum - a[1].sum).slice(0, 50)
  const ids = new Set([...top.map(([id]) => id), ...totals.keys()])
  console.log(`\n${'Vendor'.padEnd(32)} ${'stored before'.padStart(20)} ${'stored after'.padStart(20)} ${'full total'.padStart(12)}  basis`)
  for (const id of ids) {
    const b = before.get(id) ?? { n: 0, sum: 0 }
    const a = after.get(id) ?? { n: 0, sum: 0 }
    const t = totals.get(id)
    const queued = [...reviews.values()].some((r) => r.entityId === id)
    console.log(`${(nameOf.get(id) ?? '').slice(0, 31).padEnd(32)} ${`${b.n} / ${money(b.sum)}`.padStart(20)} ${`${a.n} / ${money(a.sum)}`.padStart(20)} ${(t ? money(t.totalObligated) : 'unpublished').padStart(12)}  ${t ? `UEI (${ueisOf.get(id)!.length})` : queued ? 'exact name, needs review' : 'no match'}`)
  }

  const pending = setup.length + work.length
  if (!apply) return console.log(`\nDRY RUN: ${pending} change(s) planned, nothing written. Add --apply to write.`)
  if (!pending) return console.log('\nNothing to change.')
  mkdirSync('.backfill', { recursive: true })
  const path = `.backfill/awards-${now.replace(/[:.+]/g, '-')}.json`
  writeFileSync(path, JSON.stringify(snap))
  console.log(`\nSnapshot: ${path}`)
  await write(setup)
  await write(work)
  console.log(`Applied ${pending} change(s). Undo with: npm run repair:awards -- --revert ${path}`)
}

main()
  .catch((e) => { console.error('repair-award-attribution failed:', e instanceof Error ? e.message : e); process.exitCode = 1 })
  .finally(() => client.close())
