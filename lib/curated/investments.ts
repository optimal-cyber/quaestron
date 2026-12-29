/**
 * Hand-verified private funding rounds.
 *
 * Investor → company links otherwise come only from the Surveillance Watch
 * funder feed, which covers surveillance holdings and nothing else. A defense
 * VC like Shield Capital therefore shows a fraction of its portfolio. This file
 * is where a reviewed round goes when the feed will never carry it.
 *
 * Applied by `npm run curated:investments` (dry run by default). Every entry
 * must cite the announcement it came from: a round with no source is a claim
 * nobody can check, which is exactly what this dataset must not publish.
 *
 * Add a round, open a PR, and after it merges run the script with --apply.
 */

export type CuratedSource = { url: string; title: string; domain: string; date: string }

export type CuratedInvestor = {
  /** Exact name as it appears (or should appear) in Quaestron. */
  name: string
  /** Other names the same firm may already exist under. */
  alsoMatch?: string[]
  lead: boolean
}

export type CuratedRound = {
  company: {
    name: string
    alsoMatch?: string[]
    /** Used only if the company does not exist yet. */
    type: string
    description: string
    /** ISO alpha-2, only when a cited source states it. */
    hqCountry?: string
    hqCity?: string
    website?: string
  }
  round: {
    name: string
    type: string
    /** USD. */
    amount: number
    /** YYYY-MM-DD, the announcement date. */
    date: string
  }
  investors: CuratedInvestor[]
  sources: CuratedSource[]
}

/** Validation that has to hold before anything touches a database. */
export function validateRound(r: CuratedRound): string[] {
  const problems: string[] = []
  const who = r.company.name || '(unnamed)'
  if (!r.company.name.trim()) problems.push('company name is empty')
  if (r.sources.length === 0) problems.push(`${who}: no sources`)
  for (const s of r.sources) if (!/^https:\/\//.test(s.url)) problems.push(`${who}: source is not https: ${s.url}`)
  if (!(r.round.amount > 0)) problems.push(`${who}: amount must be positive`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.round.date) || isNaN(Date.parse(r.round.date)))
    problems.push(`${who}: date must be YYYY-MM-DD`)
  if (r.investors.length === 0) problems.push(`${who}: no investors`)
  const names = r.investors.map((i) => i.name.toLowerCase())
  if (new Set(names).size !== names.length) problems.push(`${who}: duplicate investor`)
  return problems
}

export const CURATED_ROUNDS: CuratedRound[] = [
  {
    company: {
      name: 'Watchtower Labs',
      type: 'AI_ML',
      description:
        'Watchtower Labs builds AI decision-support software that helps military leaders and planners evaluate operational scenarios, starting with logistics and sustainment planning. Incubated within Shield Capital; selected by the Defense Innovation Unit for the Joint Sustainment Decision Tool program.',
    },
    round: { name: 'Seed', type: 'Seed', amount: 35_000_000, date: '2026-10-21' },
    investors: [
      { name: 'Shield Capital', alsoMatch: ['Shield Capital Partners'], lead: true },
      { name: 'Conviction', alsoMatch: ['Conviction Partners'], lead: true },
      { name: 'Founders Fund', lead: false },
    ],
    sources: [
      {
        url: 'https://shieldcap.com/news',
        title: 'Shield Capital: Investing in Watchtower Labs',
        domain: 'shieldcap.com',
        date: '2026-10-21',
      },
      {
        url: 'https://pulse2.com/watchtower-labs-raises-35-million-to-build-ai-decision-software-for-military-operations/',
        title: 'Watchtower Labs Raises $35 Million To Build AI Decision Software For Military Operations',
        domain: 'pulse2.com',
        date: '2026-10-21',
      },
    ],
  },
]
