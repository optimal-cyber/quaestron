import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createClient, type InStatement } from '@libsql/client'
import { CURATED_ROUNDS, validateRound } from '../lib/curated/investments'

/**
 * Apply the hand-verified funding rounds in lib/curated/investments.ts.
 *
 *   npm run curated:investments                   # dry run (default)
 *   npm run curated:investments -- --apply
 *   npm run curated:investments -- --revert <snapshot>
 *
 * Idempotent: a second --apply finds everything in place and writes nothing.
 *
 * Writes only what is missing. A company or investor that already exists is
 * reused, never renamed or retyped. An investor link that already exists (most
 * likely from the Surveillance Watch feed, which carries no sources) only has
 * its empty fields filled. The nightly feed sync upserts those links with an
 * empty update, so what this script adds survives it.
 *
 * All writes for a run go in one batch, so a failure leaves nothing half
 * applied. --apply saves a snapshot to .backfill/ that --revert undoes.
 *
 * Targets TURSO_DATABASE_URL when set (production), else file:dev.db.
 */

const url = process.env.TURSO_DATABASE_URL || 'file:dev.db'
const authToken = process.env.TURSO_AUTH_TOKEN
const client = createClient({ url, ...(authToken ? { authToken } : {}) })

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const revert = args.includes('--revert')

const GREEN = '\x1b[32m'
const YELLOW = '\x1b[33m'
const RED = '\x1b[31m'
const DIM = '\x1b[2m'
const RESET = '\x1b[0m'

/** Same shape Prisma writes, so rows sort and parse alongside its own. */
const isoNow = () => new Date().toISOString().replace('Z', '+00:00')
const isoDate = (ymd: string) => `${ymd}T00:00:00.000+00:00`

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const fmtUsd = (n: number) =>
  n >= 1e9 ? `$${+(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${+(n / 1e6).toFixed(1)}M` : `$${n.toLocaleString()}`

const monthYear = (ymd: string) =>
  new Date(isoDate(ymd)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })

type EntityRow = { id: string; name: string; slug: string; type: string }

type Snapshot = {
  target: string
  appliedAt: string
  createdEntityIds: string[]
  createdConnectionIds: string[]
  createdFundingRoundIds: string[]
  updatedConnections: Array<{ id: string; description: string | null; startDate: string | null; sources: string }>
}

/**
 * Exact name or alias match, case-insensitive. More than one hit is a stop:
 * attaching a $35M round to the wrong company is worse than not attaching it.
 */
async function findEntity(names: string[]): Promise<{ match: EntityRow | null; ambiguous: EntityRow[]; nearby: string[] }> {
  const lowered = names.map((n) => n.toLowerCase())
  const placeholders = lowered.map(() => '?').join(',')
  const aliasClauses = lowered.map(() => `lower(alsoKnownAs) LIKE ?`).join(' OR ')
  const res = await client.execute({
    sql: `SELECT id, name, slug, type FROM Entity WHERE lower(name) IN (${placeholders}) OR ${aliasClauses}`,
    args: [...lowered, ...lowered.map((n) => `%"${n}"%`)],
  })
  const rows = res.rows as unknown as EntityRow[]

  // Partial matches are reported, never used: they are for a human to check.
  const stem = lowered[0].split(/\s+/)[0]
  const near = await client.execute({
    sql: `SELECT name FROM Entity WHERE lower(name) LIKE ? LIMIT 10`,
    args: [`%${stem}%`],
  })
  const nearby = (near.rows as unknown as Array<{ name: string }>)
    .map((r) => r.name)
    .filter((n) => !rows.some((r) => r.name === n))

  if (rows.length > 1) return { match: null, ambiguous: rows, nearby }
  return { match: rows[0] ?? null, ambiguous: [], nearby }
}

async function countryId(alpha2: string | undefined): Promise<string | null> {
  if (!alpha2) return null
  const res = await client.execute({ sql: 'SELECT id FROM Country WHERE alpha2 = ?', args: [alpha2] })
  return (res.rows[0]?.id as string | undefined) ?? null
}

async function slugTaken(slug: string): Promise<boolean> {
  const res = await client.execute({ sql: 'SELECT 1 FROM Entity WHERE slug = ?', args: [slug] })
  return res.rows.length > 0
}

async function plan() {
  const statements: InStatement[] = []
  const snap: Snapshot = {
    target: url.replace(/\?.*$/, ''),
    appliedAt: isoNow(),
    createdEntityIds: [],
    createdConnectionIds: [],
    createdFundingRoundIds: [],
    updatedConnections: [],
  }
  let blocked = 0
  // Investors shared across rounds are created once, not once per round.
  const pendingEntities = new Map<string, string>()

  for (const r of CURATED_ROUNDS) {
    console.log(`\n${r.company.name} — ${r.round.name} ${fmtUsd(r.round.amount)} (${r.round.date})`)

    const problems = validateRound(r)
    if (problems.length) {
      for (const p of problems) console.log(`  ${RED}✗ ${p}${RESET}`)
      blocked++
      continue
    }

    const sourcesJson = JSON.stringify(r.sources)
    const now = isoNow()

    const resolve = async (
      name: string,
      alsoMatch: string[] | undefined,
      create: () => Promise<{ id: string; stmt: InStatement } | { error: string }>
    ): Promise<string | null> => {
      const key = name.toLowerCase()
      if (pendingEntities.has(key)) return pendingEntities.get(key)!
      const { match, ambiguous, nearby } = await findEntity([name, ...(alsoMatch ?? [])])
      if (ambiguous.length) {
        console.log(`  ${RED}✗ "${name}" matches ${ambiguous.length} entities: ${ambiguous.map((a) => a.slug).join(', ')}${RESET}`)
        return null
      }
      if (match) {
        console.log(`  ${DIM}= ${name}: exists (${match.slug}, ${match.type})${RESET}`)
        return match.id
      }
      if (nearby.length) console.log(`  ${YELLOW}? "${name}" not found; similar names exist: ${nearby.join(', ')}${RESET}`)
      const made = await create()
      if ('error' in made) {
        console.log(`  ${RED}✗ ${made.error}${RESET}`)
        return null
      }
      statements.push(made.stmt)
      snap.createdEntityIds.push(made.id)
      pendingEntities.set(key, made.id)
      return made.id
    }

    const insertEntity = async (
      name: string,
      type: string,
      fields: { description?: string; country?: string; city?: string; website?: string; fundingType?: string }
    ) => {
      const slug = slugify(name)
      if (await slugTaken(slug)) return { error: `slug "${slug}" already belongs to a different entity; add it to alsoMatch` }
      const id = randomUUID()
      console.log(`  ${GREEN}+ create ${type} "${name}" (${slug})${RESET}`)
      return {
        id,
        stmt: {
          sql: `INSERT INTO Entity (id, name, slug, type, description, headquartersCountryId, headquartersCity, website,
                  fundingType, sources, externalId, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            id,
            name,
            slug,
            type,
            fields.description ?? '',
            await countryId(fields.country),
            fields.city ?? null,
            fields.website ?? null,
            fields.fundingType ?? null,
            sourcesJson,
            `curated:${slug}`,
            now,
            now,
          ],
        },
      }
    }

    const companyId = await resolve(r.company.name, r.company.alsoMatch, () =>
      insertEntity(r.company.name, r.company.type, {
        description: r.company.description,
        country: r.company.hqCountry,
        city: r.company.hqCity,
        website: r.company.website,
        fundingType: 'private',
      })
    )
    if (!companyId) {
      blocked++
      continue
    }

    const investorIds: string[] = []
    let investorsOk = true
    for (const inv of r.investors) {
      const id = await resolve(inv.name, inv.alsoMatch, () =>
        insertEntity(inv.name, 'INVESTOR', { fundingType: 'private' })
      )
      if (!id) investorsOk = false
      else investorIds.push(id)
    }
    if (!investorsOk) {
      blocked++
      continue
    }

    const anyCoLead = r.investors.filter((i) => i.lead).length > 1
    for (const [i, inv] of r.investors.entries()) {
      const investorId = investorIds[i]
      const role = inv.lead ? (anyCoLead ? 'Co-led' : 'Led') : 'Participated in'
      // No value: the investor's share of the round is not disclosed, and the
      // round total is recorded once, on the FundingRound below.
      const description = `${role} ${fmtUsd(r.round.amount)} ${r.round.name.toLowerCase()} round (${monthYear(r.round.date)})`

      const existing = await client.execute({
        sql: `SELECT id, description, startDate, sources FROM Connection
              WHERE sourceEntityId = ? AND targetEntityId = ? AND connectionType = 'INVESTED_IN'`,
        args: [investorId, companyId],
      })
      const row = existing.rows[0] as unknown as
        | { id: string; description: string | null; startDate: string | null; sources: string }
        | undefined

      if (!row) {
        const id = randomUUID()
        console.log(`  ${GREEN}+ link ${inv.name} → ${r.company.name}: ${description}${RESET}`)
        statements.push({
          sql: `INSERT INTO Connection (id, sourceEntityId, targetEntityId, connectionType, description, startDate,
                  sources, confidence, createdAt)
                VALUES (?, ?, ?, 'INVESTED_IN', ?, ?, ?, 'confirmed', ?)`,
          args: [id, investorId, companyId, description, isoDate(r.round.date), sourcesJson, now],
        })
        snap.createdConnectionIds.push(id)
        continue
      }

      const fill = {
        description: row.description || description,
        startDate: row.startDate || isoDate(r.round.date),
        sources: row.sources && row.sources !== '[]' ? row.sources : sourcesJson,
      }
      if (fill.description === row.description && fill.startDate === row.startDate && fill.sources === row.sources) {
        console.log(`  ${DIM}= link ${inv.name} → ${r.company.name}: already complete${RESET}`)
        continue
      }
      console.log(`  ${GREEN}~ link ${inv.name} → ${r.company.name}: fill empty fields${RESET}`)
      statements.push({
        sql: 'UPDATE Connection SET description = ?, startDate = ?, sources = ? WHERE id = ?',
        args: [fill.description, fill.startDate, fill.sources, row.id],
      })
      snap.updatedConnections.push({ id: row.id, description: row.description, startDate: row.startDate, sources: row.sources })
    }

    const dupe = await client.execute({
      sql: `SELECT id FROM FundingRound WHERE entityId = ? AND source = 'curated' AND roundName = ? AND date = ?`,
      args: [companyId, r.round.name, isoDate(r.round.date)],
    })
    if (dupe.rows.length) {
      console.log(`  ${DIM}= round: already recorded${RESET}`)
    } else {
      const id = randomUUID()
      console.log(`  ${GREEN}+ round ${r.round.name} ${fmtUsd(r.round.amount)} on ${r.company.name}${RESET}`)
      statements.push({
        sql: `INSERT INTO FundingRound (id, entityId, roundType, roundName, amount, date, investors, sources, source,
                provider, createdAt)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'curated', 'quaestron', ?)`,
        args: [
          id,
          companyId,
          r.round.type,
          r.round.name,
          r.round.amount,
          isoDate(r.round.date),
          JSON.stringify(investorIds),
          sourcesJson,
          now,
        ],
      })
      snap.createdFundingRoundIds.push(id)
    }
  }

  return { statements, snap, blocked }
}

async function doRevert() {
  const path = args[args.indexOf('--revert') + 1]
  if (!path || !existsSync(path)) {
    console.error('Usage: --revert <path to .backfill/curated-investments-*.json>')
    process.exit(1)
  }
  const snap = JSON.parse(readFileSync(path, 'utf8')) as Snapshot
  const stmts: InStatement[] = [
    ...snap.createdFundingRoundIds.map((id) => ({ sql: 'DELETE FROM FundingRound WHERE id = ?', args: [id] })),
    ...snap.createdConnectionIds.map((id) => ({ sql: 'DELETE FROM Connection WHERE id = ?', args: [id] })),
    ...snap.updatedConnections.map((c) => ({
      sql: 'UPDATE Connection SET description = ?, startDate = ?, sources = ? WHERE id = ?',
      args: [c.description, c.startDate, c.sources, c.id],
    })),
    ...snap.createdEntityIds.map((id) => ({ sql: 'DELETE FROM Entity WHERE id = ?', args: [id] })),
  ]
  // Entities go last: anything that has since attached to one (a vendor sync,
  // a watchlist) makes the delete fail, and the batch rolls back whole.
  await client.batch(stmts, 'write')
  console.log(
    `Reverted: ${snap.createdFundingRoundIds.length} round(s), ${snap.createdConnectionIds.length} link(s), ` +
      `${snap.updatedConnections.length} restored link(s), ${snap.createdEntityIds.length} entit(ies).`
  )
}

async function main() {
  console.log(`Target: ${url.replace(/\?.*$/, '')}${url.startsWith('libsql') ? ` ${YELLOW}(PRODUCTION)${RESET}` : ''}`)
  if (revert) return doRevert()

  const { statements, snap, blocked } = await plan()

  console.log(`\n${statements.length} write(s) planned${blocked ? `, ${RED}${blocked} round(s) blocked${RESET}` : ''}.`)
  if (blocked) {
    console.log('Fix the blocked rounds before applying; nothing is written while any round is blocked.')
    process.exitCode = 1
    return
  }
  if (!apply) {
    if (statements.length) console.log(`${DIM}Dry run. Re-run with --apply to write.${RESET}`)
    return
  }
  if (statements.length === 0) return

  await client.batch(statements, 'write')
  mkdirSync('.backfill', { recursive: true })
  const file = `.backfill/curated-investments-${snap.appliedAt.replace(/[:.+]/g, '-')}.json`
  writeFileSync(file, JSON.stringify(snap, null, 2))
  console.log(`${GREEN}Applied.${RESET} Snapshot: ${file}  (undo with --revert ${file})`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
