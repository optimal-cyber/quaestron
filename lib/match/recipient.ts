/**
 * Does this federal award belong to this vendor?
 *
 * USAspending and SBIR.gov search by partial text, so "Ring" returns Honeywell
 * ManufactuRING. Nothing is stored against a vendor until it passes here.
 *
 *   confirmed  the award's recipient UEI is one of the vendor's verified UEIs
 *   probable   no verified UEI yet, and the legal name or an explicit alias is
 *              exactly equal; goes to a person, never to a public page
 *   reject     everything else
 *
 * Pure: no database, no substring or fuzzy matching.
 */

export type MatchVerdict = 'confirmed' | 'probable' | 'reject'
export type MatchBasis = 'UEI' | 'LEGAL_NAME' | 'ALIAS'

export interface RecipientProfile {
  name: string
  /** Other exact legal names, from the alias registry. Not search terms. */
  aliases: string[]
  /** Verified UEIs of the vendor and its recorded subsidiaries. */
  ueis: string[]
}

export interface AwardRecipient {
  recipientName: string | null | undefined
  recipientUei: string | null | undefined
}

export interface RecipientMatch {
  result: MatchVerdict
  basis: MatchBasis | null
}

const REJECT: RecipientMatch = { result: 'reject', basis: null }

const LEGAL_SUFFIXES = new Set([
  'inc', 'incorporated', 'llc', 'llp', 'lp', 'plc', 'pbc', 'co', 'company',
  'corp', 'corporation', 'ltd', 'limited', 'gmbh', 'ag', 'sa', 'nv', 'bv',
])

/**
 * Name with case, punctuation, a leading "the" and trailing legal suffixes
 * removed. Unlike normalizeVendorName it keeps words such as "systems" and
 * "group": "EDGE Group" is not "EDGE".
 */
export function legalNameKey(name: string | null | undefined): string {
  const words = (name ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    // "L.L.C." -> "LLC", but "C3.ai" -> "C3 ai"
    .replace(/\b(?:[a-z]\.){2,}/g, (m) => m.replace(/\./g, ''))
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  if (words.length > 1 && words[0] === 'the') words.shift()
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1])) words.pop()
  return words.join(' ')
}

export function normalizeUei(uei: string | null | undefined): string {
  return (uei ?? '').trim().toUpperCase()
}

export function matchRecipient(vendor: RecipientProfile, award: AwardRecipient): RecipientMatch {
  const uei = normalizeUei(award.recipientUei)
  // An award with no UEI (older SBIR rows) contradicts nothing, so it can still
  // be probable by name.
  if (vendor.ueis.length > 0 && uei) {
    return vendor.ueis.some((u) => normalizeUei(u) === uei)
      ? { result: 'confirmed', basis: 'UEI' }
      : REJECT
  }

  const recipient = legalNameKey(award.recipientName)
  if (!recipient) return REJECT
  if (recipient === legalNameKey(vendor.name)) return { result: 'probable', basis: 'LEGAL_NAME' }
  if (vendor.aliases.some((a) => legalNameKey(a) === recipient)) return { result: 'probable', basis: 'ALIAS' }
  return REJECT
}
