import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { awardSearchEndDate } from './window'
import { searchAwardsByRecipient } from '@/lib/clients/usaspending'

/**
 * Five award searches hardcoded end_date 2026-12-31, so awards signed after New
 * Year would silently stop appearing. Expected values are typed by hand.
 */
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('awardSearchEndDate', () => {
  it('returns the UTC date of the moment it is asked about', () => {
    expect(awardSearchEndDate(new Date('2027-01-02T15:00:00Z'))).toBe('2027-01-02')
    expect(awardSearchEndDate(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12-31')
    expect(awardSearchEndDate(new Date('2028-02-29T00:00:00Z'))).toBe('2028-02-29')
  })

  it('is recomputed per call, so a warm process crossing midnight does not go stale', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-31T12:00:00Z'))
    expect(awardSearchEndDate()).toBe('2026-12-31')
    vi.setSystemTime(new Date('2027-01-02T12:00:00Z'))
    expect(awardSearchEndDate()).toBe('2027-01-02')
  })
})

describe('the USAspending request', () => {
  it('asks for awards through 2027-01-02 when run on 2027-01-02', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-02T12:00:00Z'))
    const fetchMock = vi.fn(async () => Response.json({ results: [] }))
    vi.stubGlobal('fetch', fetchMock)

    await searchAwardsByRecipient({ recipient: 'Testcorp' })

    const init = (fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1]
    expect(JSON.parse(init.body).filters.time_period).toEqual([
      { start_date: '2007-10-01', end_date: '2027-01-02' },
    ])
  })
})

describe('no award search carries a literal end date', () => {
  it.each([
    'lib/clients/usaspending.ts',
    'app/api/sync/seed-federal-contracts/route.ts',
    'app/api/sync/seed-sbir/route.ts',
    'app/api/sync/seed-contracts/route.ts',
    'prisma/seed-contracts.ts',
  ])('%s', (file) => {
    const source = readFileSync(file, 'utf8')
    expect(source).not.toMatch(/end_date:\s*['"]\d{4}/)
    expect(source).toContain('end_date: awardSearchEndDate()')
  })
})
