import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth', () => ({ getSessionUser: async () => null }))

import { prisma } from '@/lib/db'
import { syncVendor } from './sync-vendor'
import { runAlertEngine } from '@/lib/alerts/engine'
import { POST as weeklySync } from '@/app/api/cron/weekly-sync/route'
import { GET as vendorGet } from '@/app/api/vendor/[slug]/route'
import { POST as seedContracts } from '@/app/api/sync/seed-contracts/route'
import { POST as seedFederal } from '@/app/api/sync/seed-federal-contracts/route'
import { POST as seedSbir } from '@/app/api/sync/seed-sbir/route'

/**
 * AWARD_INGEST_ENABLED must be exactly "true" before anything writes awards.
 *
 * The recipient search is a substring match ("Ring" returns Honeywell), so each
 * enrichment run spreads wrong attributions. These tests fail if any write path
 * slips past the flag.
 */
const SYNCED = new Date('2026-06-01T00:00:00Z')
let entityId: string
let fetchMock: ReturnType<typeof vi.fn>

const usaspendingAward = {
  'Award ID': 'DE-TEST-1',
  generated_internal_id: 'CONT_AWD_TEST',
  'Recipient Name': 'HONEYWELL TEST LLC',
  'Award Amount': 44_500_000_000,
  'Awarding Agency': 'Department of Energy',
  'Awarding Sub Agency': 'Department of Energy',
  'Start Date': '2020-01-01',
  'End Date': '2026-01-01',
  Description: 'WRONG RECIPIENT',
}

beforeEach(async () => {
  vi.stubEnv('AWARD_INGEST_ENABLED', undefined)
  vi.stubEnv('CRON_SECRET', '')
  vi.stubEnv('SYNC_API_KEY', '')
  vi.stubEnv('ADMIN_SECRET', '')
  vi.stubEnv('SAM_SECRET', 'test-key')
  vi.stubEnv('SAM_GOV_API_KEY', 'test-key')
  vi.stubEnv('RESEND_API_KEY', '')

  await prisma.alertEvent.deleteMany({})
  await prisma.alertRule.deleteMany({})
  await prisma.watchlistItem.deleteMany({})
  await prisma.watchlist.deleteMany({})
  await prisma.contract.deleteMany({})
  await prisma.federalContract.deleteMany({})
  await prisma.fundingRound.deleteMany({})
  await prisma.atoSyncLog.deleteMany({})
  await prisma.samRegistration.deleteMany({})
  await prisma.entity.deleteMany({ where: { slug: { startsWith: 'holdco' } } })

  const e = await prisma.entity.create({
    data: {
      name: 'Holdco', slug: 'holdco', type: 'CLOUD_INFRA', description: 'x',
      vendorSyncedAt: SYNCED, riskFlags: '["SAM_INACTIVE"]',
    },
  })
  entityId = e.id
  await prisma.fundingRound.create({
    data: { entityId, source: 'government', roundName: 'Federal Awards FY24', amount: 7 },
  })

  fetchMock = vi.fn(async () => Response.json({ results: [usaspendingAward], page_metadata: { hasNext: false } }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function expectNothingWritten() {
  expect(await prisma.contract.count()).toBe(0)
  expect(await prisma.federalContract.count()).toBe(0)
  expect(await prisma.fundingRound.count({ where: { entityId } })).toBe(1)
  const e = await prisma.entity.findUniqueOrThrow({ where: { id: entityId } })
  expect(e.vendorSyncedAt?.toISOString()).toBe('2026-06-01T00:00:00.000Z')
  expect(e.totalFederalObligated).toBeNull()
  expect(e.uei).toBeNull()
}

describe('syncVendor with award ingest off', () => {
  it.each([undefined, '', 'false', '1', 'TRUE'])('writes no awards when the flag is %j', async (value) => {
    vi.stubEnv('AWARD_INGEST_ENABLED', value)
    const r = await syncVendor({ name: 'Holdco', force: true })
    expect(r.awardIngestPaused).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    await expectNothingWritten()
  })

  it('keeps a SAM_INACTIVE flag it had no way to re-check', async () => {
    const r = await syncVendor({ name: 'Holdco', force: true })
    expect(r.riskFlags).toContain('SAM_INACTIVE')
  })

  it('refuses to create a vendor it does not know', async () => {
    await expect(syncVendor({ name: 'Holdco Unknown Widgets' })).rejects.toThrow(/paused/i)
    expect(await prisma.entity.count({ where: { name: 'Holdco Unknown Widgets' } })).toBe(0)
  })

  it('does ingest when the flag is exactly "true"', async () => {
    vi.stubEnv('AWARD_INGEST_ENABLED', 'true')
    const r = await syncVendor({ name: 'Holdco', force: true })
    expect(r.awardIngestPaused).toBe(false)
    expect(await prisma.contract.count({ where: { entityId } })).toBeGreaterThan(0)
  })
})

describe('callers with award ingest off', () => {
  it('weekly cron skips vendors, records no sync, and still runs alerts', async () => {
    const res = await weeklySync(new NextRequest('http://t/api/cron/weekly-sync'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.awardIngestPaused).toBe(true)
    expect(body.refreshed).toBe(0)
    expect(body.userAlerts).toHaveProperty('rulesEvaluated')
    expect(await prisma.atoSyncLog.count({ where: { source: 'weekly-sync' } })).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
    await expectNothingWritten()
  })

  it('vendor page does not build an unknown vendor from ?name=', async () => {
    const res = await vendorGet(
      new NextRequest('http://t/api/vendor/holdco-new?name=Holdco%20New'),
      { params: Promise.resolve({ slug: 'holdco-new' }) }
    )
    expect(res.status).toBe(404)
    expect(await prisma.entity.count({ where: { slug: 'holdco-new' } })).toBe(0)
  })

  it.each([
    ['seed-contracts', seedContracts],
    ['seed-federal-contracts', seedFederal],
    ['seed-sbir', seedSbir],
  ])('%s refuses to run', async (name, handler) => {
    const res = await handler(new NextRequest(`http://t/api/sync/${name}`, { method: 'POST' }))
    expect(res.status).toBe(409)
    expect(fetchMock).not.toHaveBeenCalled()
    await expectNothingWritten()
  })

  it('NEW_CONTRACT and NEW_SBIR_AWARD rules raise nothing', async () => {
    const user = await prisma.user.upsert({
      where: { email: 'hold@test.local' }, update: {}, create: { email: 'hold@test.local', tier: 'PRO' },
    })
    const w = await prisma.watchlist.create({ data: { userId: user.id, name: 'W' } })
    await prisma.watchlistItem.create({
      data: { watchlistId: w.id, targetType: 'ENTITY', targetId: entityId, targetKey: entityId, label: 'Holdco' },
    })
    for (const ruleType of ['NEW_CONTRACT', 'NEW_SBIR_AWARD']) {
      await prisma.alertRule.create({ data: { userId: user.id, watchlistId: w.id, ruleType, frequency: 'DAILY' } })
    }
    await prisma.contract.create({ data: { entityId, awardId: 'H-1', value: 9_000_000 } })
    await prisma.contract.create({ data: { entityId, awardId: 'H-2', value: 9_000_000, sbirProgram: 'SBIR' } })

    const paused = await runAlertEngine({ frequencies: ['DAILY'] })
    expect(paused.eventsCreated).toBe(0)
    expect(paused.rulesSkipped).toBe(2)
    expect(paused.errors).toEqual([])

    vi.stubEnv('AWARD_INGEST_ENABLED', 'true')
    expect((await runAlertEngine({ frequencies: ['DAILY'] })).eventsCreated).toBeGreaterThan(0)
  })
})
