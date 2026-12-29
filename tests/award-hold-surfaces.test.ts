import { beforeAll, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth', () => ({
  apiRequireTier: async () => ({ ok: true, user: { id: 'u', tier: 'PRO' } }),
  apiRequireUser: async () => ({ ok: true, user: { id: 'u', tier: 'PRO' } }),
  getSessionUser: async () => null,
}))

import { prisma } from '@/lib/db'
import { obligatedLabel } from '@/lib/awards/hold'
import { buildDossier } from '@/lib/vendor/build-dossier'
import { buildCrosswalk } from '@/lib/compliance/crosswalk'
import { buildInsights } from '@/lib/compliance/insights'
import { queryUniverse } from '@/lib/compliance/universe'
import { buildCoverageStats } from '@/lib/coverage'
import { runTool } from '@/lib/ai/tools'
import { GET as vendors } from '@/app/api/vendors/route'
import { GET as contracts } from '@/app/api/contracts/route'
import { GET as sbir } from '@/app/api/sbir/route'
import { GET as entities } from '@/app/api/entities/route'
import { GET as entityById } from '@/app/api/entities/[id]/route'
import { GET as connections } from '@/app/api/connections/route'
import { GET as funders } from '@/app/api/funders-stats/route'
import { GET as contractsIntel } from '@/app/api/ato/contracts-intel/route'
import { GET as atoStats } from '@/app/api/ato/stats/route'
import { GET as exportContracts } from '@/app/api/export/contracts/route'
import { GET as exportCrosswalk } from '@/app/api/export/crosswalk/route'
import { GET as exportCompliance } from '@/app/api/export/compliance/route'

/**
 * Every surface that could publish an award figure, checked against one vendor
 * whose award data is wrong. Each figure is distinctive, so a leak shows up as a
 * substring no matter which field carries it.
 */
const LEAKS = ['114900000000', '44500000000', '1234567', '7654321', 'AGENCY-LEAK', 'DESCRIPTION-LEAK']

beforeAll(async () => {
  const wrong = await prisma.entity.create({
    data: {
      name: 'Wrongring', slug: 'wrongring', type: 'CLOUD_INFRA', description: 'Doorbells',
      vendorSyncedAt: new Date('2026-12-01T00:00:00Z'),
      totalFederalObligated: 114_900_000_000,
      primaryAgency: 'AGENCY-LEAK',
      agencyBreakdown: JSON.stringify([{ agency: 'AGENCY-LEAK', awardCount: 3, totalObligated: 114_900_000_000 }]),
      setAsides: '["SDVOSB"]', businessSize: 'SMALL',
    },
  })
  // Synced, no awards found: today this vendor is published as $0 "whitespace".
  const empty = await prisma.entity.create({
    data: {
      name: 'Zerocloud', slug: 'zerocloud', type: 'CLOUD_INFRA', description: 'Cloud',
      vendorSyncedAt: new Date('2026-12-01T00:00:00Z'),
    },
  })
  const investor = await prisma.entity.create({
    data: { name: 'Fundco', slug: 'fundco', type: 'INVESTOR', description: 'VC', totalFederalObligated: 114_900_000_000 },
  })
  await prisma.connection.create({
    data: { sourceEntityId: investor.id, targetEntityId: wrong.id, connectionType: 'INVESTED_IN' },
  })
  await prisma.contract.create({
    data: { entityId: wrong.id, awardId: 'S-1', value: 44_500_000_000, description: 'DESCRIPTION-LEAK', awardDate: new Date('2024-01-01') },
  })
  await prisma.contract.create({
    data: {
      entityId: wrong.id, awardId: 'S-2', value: 1_234_567, description: 'DESCRIPTION-LEAK', sbirProgram: 'SBIR',
      sbirPhase: 'II', sbirBranch: 'AGENCY-LEAK', sbirAwardYear: 2024,
    },
  })
  await prisma.federalContract.create({
    data: {
      awardId: 'S-3', recipientName: 'X', awardAmount: 44_500_000_000, description: 'DESCRIPTION-LEAK',
      awardingAgency: 'AGENCY-LEAK', atoRelevanceScore: 90,
    },
  })
  await prisma.fundingRound.createMany({
    data: [
      { entityId: wrong.id, source: 'government', roundName: 'Federal Awards', amount: 7_654_321 },
      { entityId: wrong.id, source: 'apollo', roundName: 'Series A', amount: 5_000_000 },
      { entityId: wrong.id, source: null, roundName: 'Seed', amount: 250_000 },
    ],
  })
  for (const [packageId, e] of [['FR-W', wrong], ['FR-Z', empty]] as const) {
    await prisma.fedrampAuthorization.create({
      data: { packageId, csoName: `${e.name} Cloud`, cspName: e.name, status: 'Authorized', impactLevel: 'High', entityId: e.id },
    })
  }
})

const get = (path: string) => new NextRequest(`http://t${path}`)
const json = async (res: Response) => JSON.parse(await res.text())
const slugCtx = (id: string) => ({ params: Promise.resolve({ id }) })

const surfaces: [string, () => Promise<unknown>][] = [
  ['/api/vendors', async () => json(await vendors(get('/api/vendors')))],
  ['/api/contracts', async () => json(await contracts(get('/api/contracts')))],
  ['/api/sbir', async () => json(await sbir(get('/api/sbir')))],
  ['/api/entities', async () => json(await entities(get('/api/entities')))],
  ['/api/entities/[id]', async () => json(await entityById(get('/api/entities/wrongring'), slugCtx('wrongring')))],
  ['/api/entities/[id] via investor', async () => json(await entityById(get('/api/entities/fundco'), slugCtx('fundco')))],
  ['/api/connections', async () => json(await connections(get('/api/connections')))],
  ['/api/funders-stats', async () => json(await funders())],
  ['/api/ato/contracts-intel', async () => json(await contractsIntel(get('/api/ato/contracts-intel')))],
  ['/api/ato/stats', async () => json(await atoStats(get('/api/ato/stats')))],
  ['dossier', async () => buildDossier((await prisma.entity.findUniqueOrThrow({ where: { slug: 'wrongring' } })).id)],
  ['crosswalk', () => buildCrosswalk('wrongring')],
  ['insights', () => buildInsights()],
  ['universe', () => queryUniverse({ sort: 'obligated' })],
  ['coverage', () => buildCoverageStats()],
  ['export contracts', async () => (await exportContracts(get('/x?format=csv'))).text()],
  ['export crosswalk', async () => (await exportCrosswalk(get('/x?format=csv&entity=wrongring'))).text()],
  ['export compliance', async () => (await exportCompliance(get('/x?format=csv'))).text()],
  ['analyst get_entity_profile', async () => (await runTool('get_entity_profile', { slug: 'wrongring' })).result],
  ['analyst list_contracts', async () => (await runTool('list_contracts', { entitySlug: 'wrongring', agency: null, minValue: null, since: null })).result],
  ['analyst list_authorizations', async () => (await runTool('list_authorizations', { level: null, status: null, expiringWithinDays: null, agency: null })).result],
  ['analyst get_funding', async () => (await runTool('get_funding', { entitySlug: 'wrongring' })).result],
]

describe('no surface publishes an unverified award figure', () => {
  it.each(surfaces)('%s', async (_name, load) => {
    const out = await load()
    const text = typeof out === 'string' ? out : JSON.stringify(out)
    for (const leak of LEAKS) expect(text).not.toContain(leak)
    // Saying nothing is not enough: the reader must be told why it is blank.
    expect(text).toMatch(/"awardsUnderReview":true|Award history under review/)
  })
})

describe('unknown is never reported as zero', () => {
  it('labels a null, zero or real total the same way while under review', () => {
    expect(obligatedLabel(null, true)).toBe('Award history under review')
    expect(obligatedLabel(0, true)).toBe('Award history under review')
    expect(obligatedLabel(114_900_000_000, true)).toBe('Award history under review')
    expect(obligatedLabel(null, false)).toBe('—')
    expect(obligatedLabel(0, false)).toBe('$0')
    expect(obligatedLabel(2_500_000, false)).toBe('$2.5M')
  })

  it('does not call a synced vendor with no awards whitespace', async () => {
    const c = await buildCrosswalk('zerocloud')
    expect(c?.whitespace).toBe(false)
    expect(c?.spendDataAvailable).toBe(false)
    expect(c?.spend.totalFederalObligated).toBeNull()
    expect(c?.spend.contractCount).toBeNull()
    expect((await buildInsights()).whitespace).toEqual([])
  })

  it('returns null counts and totals, not 0', async () => {
    const d = await buildDossier((await prisma.entity.findUniqueOrThrow({ where: { slug: 'zerocloud' } })).id)
    expect(d?.pastPerformance.totalObligated).toBeNull()
    expect(d?.pastPerformance.contractCount).toBeNull()
    expect(d?.sbir.totalAwards).toBeNull()
    expect(d?.funding.governmentTotal).toBeNull()
    expect((await json(await contracts(get('/api/contracts')))).total).toBeNull()
    expect((await json(await sbir(get('/api/sbir')))).total).toBeNull()
  })
})

describe('what does not come from awards stays visible', () => {
  it('keeps private funding', async () => {
    const d = await buildDossier((await prisma.entity.findUniqueOrThrow({ where: { slug: 'wrongring' } })).id)
    expect(d?.funding.privateTotal).toBe(5_250_000)
    expect(d?.funding.rounds.map((r) => r.roundName).sort()).toEqual(['Seed', 'Series A'])
    const f = await json(await funders())
    expect(f.funding.privateTotal).toBe(5_250_000)
    expect(f.funding.governmentTotal).toBeNull()
    expect(f.funding.totalFunding).toBeNull()
    expect(f.funding.fundedVendorCount).toBeNull()
  })

  it('keeps authorizations and does not rank vendors by hidden dollars', async () => {
    expect((await buildCrosswalk('wrongring'))?.authorizations.summary.total).toBe(1)
    const v = await json(await vendors(get('/api/vendors?sort=obligated')))
    const names = v.vendors.map((x: { name: string }) => x.name)
    expect(names).toEqual([...names].sort())
  })
})

describe('funding round count on /data', () => {
  it('is unknown while under review, not 0', async () => {
    // Production held 770 rounds, all government, and published "0".
    expect((await buildCoverageStats()).relationships.fundingRounds).toBeNull()
  })
})
