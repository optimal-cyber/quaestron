import 'dotenv/config'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createClient } from '@libsql/client'
import { CURATED_ENTITY_TYPES } from '../lib/curated/entity-types'

/**
 * Write the hand-corrected types in lib/curated/entity-types.ts.
 *
 *   npm run fix:types                          # dry run (default)
 *   npm run fix:types -- --apply
 *   npm run fix:types -- --revert <snapshot>
 *
 * --apply saves the previous types to .backfill/ first, and writes in one batch
 * so a failure leaves nothing half applied.
 *
 * Targets TURSO_DATABASE_URL when set (production), else file:dev.db.
 */

const url = process.env.TURSO_DATABASE_URL || 'file:dev.db'
const authToken = process.env.TURSO_AUTH_TOKEN
const client = createClient({ url, ...(authToken ? { authToken } : {}) })
const args = process.argv.slice(2)

interface TypeRow { id: string; slug: string; type: string }

async function writeTypes(rows: TypeRow[]) {
  await client.batch(
    rows.map((r) => ({ sql: 'UPDATE Entity SET type = ? WHERE id = ?', args: [r.type, r.id] })),
    'write'
  )
}

async function main() {
  console.log(`\nTarget: ${url.startsWith('file:') ? url : 'REMOTE (production)'}`)

  if (args.includes('--revert')) {
    const path = args[args.indexOf('--revert') + 1]
    if (!path || !existsSync(path)) throw new Error('Usage: --revert <path to .backfill/entity-types-*.json>')
    const { rows } = JSON.parse(readFileSync(path, 'utf8')) as { rows: TypeRow[] }
    await writeTypes(rows)
    console.log(`Reverted ${rows.length} entity type(s).`)
    return
  }

  const slugs = Object.keys(CURATED_ENTITY_TYPES)
  const res = await client.execute({
    sql: `SELECT id, slug, type FROM Entity WHERE slug IN (${slugs.map(() => '?').join(',')})`,
    args: slugs,
  })
  const current = res.rows.map((r) => ({ id: String(r.id), slug: String(r.slug), type: String(r.type) }))
  const changes = current.filter((r) => r.type !== CURATED_ENTITY_TYPES[r.slug])
  const missing = slugs.filter((s) => !current.some((r) => r.slug === s))

  console.log(`${changes.length} to change, ${current.length - changes.length} already correct, ${missing.length} not found`)
  for (const r of changes) console.log(`  ${r.slug}: ${r.type} -> ${CURATED_ENTITY_TYPES[r.slug]}`)
  if (missing.length) console.log(`  not found: ${missing.join(', ')}`)

  if (!args.includes('--apply')) {
    console.log('\nDRY RUN: nothing written. Add --apply to write.')
    return
  }
  if (changes.length === 0) return

  mkdirSync('.backfill', { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const path = `.backfill/entity-types-${stamp}.json`
  writeFileSync(path, JSON.stringify({ takenAt: stamp, rows: changes }, null, 2))
  await writeTypes(changes.map((r) => ({ ...r, type: CURATED_ENTITY_TYPES[r.slug] })))
  console.log(`\nChanged ${changes.length}. Undo with: npm run fix:types -- --revert ${path}`)
}

main()
  .catch((err) => {
    console.error('fix-entity-types failed:', err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => client.close())
