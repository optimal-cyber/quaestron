import 'dotenv/config'
import { createClient } from '@libsql/client'

/**
 * Tables and columns for award attribution (Phase 1).
 *
 *   npm run migrate:turso:attribution              # dry run (default)
 *   npm run migrate:turso:attribution -- --apply
 *
 * MUST run on production BEFORE the code that uses it is deployed: the Prisma
 * client selects the new Contract columns on every full-row query.
 *
 * Purely additive, re-runnable, and harmless to the code already deployed.
 */

const url = process.env.TURSO_DATABASE_URL || 'file:dev.db'
const authToken = process.env.TURSO_AUTH_TOKEN
const client = createClient({ url, ...(authToken ? { authToken } : {}) })

const COLUMNS: [string, string][] = [['Contract', 'recipientName'], ['Contract', 'recipientUei'], ['Contract', 'matchBasis']]
const NOW = `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`
const DDL = [
  `CREATE TABLE IF NOT EXISTS "EntityUei" ("id" TEXT NOT NULL PRIMARY KEY, "entityId" TEXT NOT NULL, "uei" TEXT NOT NULL, "legalName" TEXT NOT NULL, "relation" TEXT NOT NULL, "parentUei" TEXT, "source" TEXT NOT NULL, "verifiedAt" ${NOW}, "createdAt" ${NOW}, CONSTRAINT "EntityUei_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "EntityUei_uei_key" ON "EntityUei"("uei")`,
  `CREATE INDEX IF NOT EXISTS "EntityUei_entityId_idx" ON "EntityUei"("entityId")`,
  `CREATE TABLE IF NOT EXISTS "AwardMatchReview" ("id" TEXT NOT NULL PRIMARY KEY, "kind" TEXT NOT NULL, "entityId" TEXT NOT NULL, "recipientName" TEXT NOT NULL, "recipientUei" TEXT NOT NULL DEFAULT '', "recordCount" INTEGER NOT NULL DEFAULT 1, "totalValue" REAL, "details" TEXT NOT NULL DEFAULT '{}', "status" TEXT NOT NULL DEFAULT 'PENDING', "lastSeenAt" ${NOW}, "createdAt" ${NOW}, "updatedAt" DATETIME NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "AwardMatchReview_kind_entityId_recipientUei_recipientName_key" ON "AwardMatchReview"("kind", "entityId", "recipientUei", "recipientName")`,
  `CREATE INDEX IF NOT EXISTS "AwardMatchReview_status_idx" ON "AwardMatchReview"("status")`,
  `CREATE TABLE IF NOT EXISTS "AwardQuarantine" ("id" TEXT NOT NULL PRIMARY KEY, "awardId" TEXT, "previousEntityId" TEXT NOT NULL, "recipientName" TEXT, "recipientUei" TEXT, "reason" TEXT NOT NULL, "row" TEXT NOT NULL, "createdAt" ${NOW})`,
  `CREATE INDEX IF NOT EXISTS "AwardQuarantine_reason_idx" ON "AwardQuarantine"("reason")`,
  `CREATE INDEX IF NOT EXISTS "AwardQuarantine_recipientUei_idx" ON "AwardQuarantine"("recipientUei")`,
]

async function main() {
  console.log(`Target: ${url.startsWith('file:') ? url : 'REMOTE (production)'}`)
  const existing = new Set((await client.execute(`SELECT name FROM sqlite_master WHERE type IN ('table','index')`)).rows.map((r) => String(r.name)))
  const todo = DDL.filter((sql) => !existing.has(sql.match(/EXISTS "(\w+)"/)![1]))
  for (const [table, column] of COLUMNS) {
    const has = (await client.execute(`PRAGMA table_info("${table}")`)).rows.some((r) => r.name === column)
    if (!has) todo.push(`ALTER TABLE "${table}" ADD COLUMN "${column}" TEXT`)
  }
  console.log(`${todo.length} statement(s) to run`)
  for (const sql of todo) console.log(`  ${sql.slice(0, 110)}`)
  if (!process.argv.includes('--apply')) return console.log('\nDRY RUN: nothing written. Add --apply to write.')
  if (todo.length) await client.batch(todo, 'write')
  console.log('Applied.')
}

main()
  .catch((e) => { console.error('Migration failed:', e instanceof Error ? e.message : e); process.exitCode = 1 })
  .finally(() => client.close())
