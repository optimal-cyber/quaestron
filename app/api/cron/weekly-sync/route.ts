import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { awardIngestEnabled } from '@/lib/awards/hold'
import { syncVendor } from '@/lib/vendor/sync-vendor'
import { requireCronRequest } from '@/lib/admin-auth'
import { runAlertEngine } from '@/lib/alerts/engine'
import { sendDigests } from '@/lib/alerts/digest'

/**
 * Weekly vendor refresh — keeps SBIR/STTR, federal contracts, SAM registration
 * and agency relationships from drifting stale (the old seed-* routes were
 * manual-only). Bounded per invocation for Vercel timeout budgets; processes
 * the stalest vendors first so successive weeks rotate through the universe.
 * Guarded by CRON_SECRET (Bearer), matching the daily-sync cron.
 *
 * While AWARD_INGEST_ENABLED is off the vendor refresh is skipped and only the
 * weekly alerts and digest run.
 */

export const maxDuration = 300

export async function POST(request: NextRequest) {
  const cron = requireCronRequest(request)
  if (!cron.ok) return cron.response

  const sp = request.nextUrl.searchParams
  const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '25')))
  const staleAfterDays = parseInt(sp.get('staleDays') || '6')
  const staleBefore = new Date()
  staleBefore.setDate(staleBefore.getDate() - staleAfterDays)

  const ingestAwards = awardIngestEnabled()

  // Real vendors only (exclude agencies, investors); stalest first (nulls first).
  const vendors = !ingestAwards ? [] : await prisma.entity.findMany({
    where: {
      type: { notIn: ['GOVERNMENT', 'INVESTOR'] },
      OR: [{ vendorSyncedAt: null }, { vendorSyncedAt: { lt: staleBefore } }],
    },
    orderBy: [{ vendorSyncedAt: 'asc' }],
    take: limit,
    select: { name: true, uei: true },
  })

  const start = Date.now()
  let refreshed = 0
  let failed = 0
  const errors: string[] = []

  for (const v of vendors) {
    try {
      await syncVendor({ name: v.name, uei: v.uei ?? undefined, maxPages: 2 })
      refreshed++
    } catch (e) {
      failed++
      errors.push(`${v.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // No log entry for a skipped refresh: /data would report it as fresh.
  if (ingestAwards) await prisma.atoSyncLog.upsert({
    where: { source: 'weekly-sync' },
    create: {
      source: 'weekly-sync', lastSyncAt: new Date(),
      recordsAdded: refreshed, recordsUpdated: 0, recordsFailed: failed,
      status: failed > 0 && refreshed === 0 ? 'failed' : 'success',
    },
    update: {
      lastSyncAt: new Date(),
      recordsAdded: refreshed, recordsUpdated: 0, recordsFailed: failed,
      status: failed > 0 && refreshed === 0 ? 'failed' : 'success',
    },
  })

  // Weekly-cadence rules evaluate after the vendor refresh above, so risk-flag
  // and contract changes from this run are visible to them. Both steps are
  // isolated — an alert failure must not fail a sync that already succeeded.
  let userAlerts: unknown = null
  try {
    userAlerts = await runAlertEngine({ frequencies: ['WEEKLY'], lookbackDays: 8 })
  } catch (e) {
    console.error('[alerts] engine failed:', e)
    userAlerts = { error: e instanceof Error ? e.message : String(e) }
  }

  let digest: unknown = null
  try {
    digest = await sendDigests('WEEKLY')
  } catch (e) {
    console.error('[alerts] weekly digest failed:', e)
    digest = { error: e instanceof Error ? e.message : String(e) }
  }

  return NextResponse.json({
    message: ingestAwards
      ? 'Weekly vendor sync complete'
      : 'Vendor sync skipped: award ingest is paused. Alerts and digest ran.',
    awardIngestPaused: !ingestAwards,
    processed: vendors.length,
    refreshed,
    failed,
    elapsed: `${((Date.now() - start) / 1000).toFixed(1)}s`,
    errors: errors.slice(0, 20),
    userAlerts,
    digest,
  })
}

export async function GET(request: NextRequest) {
  return POST(request)
}
