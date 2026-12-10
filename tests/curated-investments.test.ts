import { describe, expect, it } from 'vitest'
import { CURATED_ROUNDS, validateRound, type CuratedRound } from '@/lib/curated/investments'

describe('curated investments', () => {
  it('every curated round passes validation', () => {
    for (const r of CURATED_ROUNDS) expect(validateRound(r), r.company.name).toEqual([])
  })

  it('rejects a round with no sources', () => {
    const r: CuratedRound = { ...CURATED_ROUNDS[0], sources: [] }
    expect(validateRound(r)).toContain(`${r.company.name}: no sources`)
  })

  it('rejects a malformed date and a non-positive amount', () => {
    const r: CuratedRound = { ...CURATED_ROUNDS[0], round: { ...CURATED_ROUNDS[0].round, amount: 0, date: 'Oct 2026' } }
    const problems = validateRound(r)
    expect(problems.some((p) => p.includes('amount'))).toBe(true)
    expect(problems.some((p) => p.includes('date'))).toBe(true)
  })
})
