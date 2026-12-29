import { describe, expect, it } from 'vitest'
import { legalNameKey, matchRecipient } from './recipient'

/**
 * Names and UEIs are real rows from production, typed by hand. The vendors in
 * the first block each held billions of dollars belonging to someone else.
 */
const noUei = (name: string, aliases: string[] = []) => ({ name, aliases, ueis: [] as string[] })
const award = (recipientName: string, recipientUei: string | null = null) => ({ recipientName, recipientUei })

describe('names that merely contain the vendor name are rejected', () => {
  it.each([
    ['Ring', 'HONEYWELL FEDERAL MANUFACTURING & TECHNOLOGIES, LLC'],
    ['Ring', 'ALTAIR ENGINEERING INC.'],
    ['Vanta', 'ADVANTAGED SOLUTIONS, LLC'],
    ['Vanta', 'VANTAGE INDUSTRIES INC'],
    ['Max', 'MAXIMUS FEDERAL SERVICES, INC.'],
    ['Max', 'GXC MAX INC'],
    ['SIO', 'SAVANNAH RIVER MISSION COMPLETION, LLC'],
    ['EDGE', 'HEALTHEDGE SOFTWARE, INC.'],
    ['EDGE', 'PRESCIENT EDGE CORPORATION'],
    ['SAIC', 'MOSAIC ATM, INC.'],
    ['CACI', 'ACACIA CENTER FOR JUSTICE'],
    ['Cisco', 'REGENTS OF THE UNIVERSITY OF CALIFORNIA, SAN FRANCISCO, THE'],
  ])('%s is not %s', (vendor, recipient) => {
    expect(matchRecipient(noUei(vendor), award(recipient)).result).toBe('reject')
  })

  it('does not treat an industry word as noise', () => {
    // normalizeVendorName strips "technologies", "systems", "group"; these are
    // different companies.
    expect(matchRecipient(noUei('Max'), award('MAX TECHNOLOGIES INC')).result).toBe('reject')
    expect(matchRecipient(noUei('EDGE'), award('EDGE GROUP LLC')).result).toBe('reject')
  })
})

describe('UEI decides when the vendor has verified UEIs', () => {
  const palantir = { name: 'Palantir', aliases: [], ueis: ['FSY4LVSBGWB7', 'HNN4F9JZWDY8'] }

  it('confirms a listed UEI whatever the name says', () => {
    expect(matchRecipient(palantir, award('PALANTIR USG INC', 'HNN4F9JZWDY8'))).toMatchObject({ result: 'confirmed', basis: 'UEI' })
  })

  it('rejects a same-named company with another UEI', () => {
    // Two different registrants: ours in Tampa, and an unrelated "OPTIMAL LLC".
    const optimal = { name: 'Optimal, LLC', aliases: [], ueis: ['TYMSGKDF2K48'] }
    expect(matchRecipient(optimal, award('OPTIMAL LLC', 'E431NNBF1755')).result).toBe('reject')
    expect(matchRecipient(optimal, award('OPTIMAL, LLC', 'TYMSGKDF2K48')).result).toBe('confirmed')
  })

  it('ignores case and stray spaces in UEIs', () => {
    expect(matchRecipient(palantir, award('X', ' hnn4f9jzwdy8 ')).result).toBe('confirmed')
  })
})

describe('without a verified UEI an exact name is only probable', () => {
  it.each([
    ['CoreCivic', [], 'CORECIVIC, INC.'],
    ['Unisys', [], 'UNISYS CORPORATION'],
    ['RTX', ['Raytheon Company'], 'RAYTHEON COMPANY'],
    ['Raytheon', ['RTX Corporation'], 'RTX CORPORATION'],
    ['SAIC', ['Science Applications International Corporation'], 'SCIENCE APPLICATIONS INTERNATIONAL CORPORATION'],
    ['CACI', ['CACI International Inc'], 'CACI INTERNATIONAL INC'],
  ])('%s', (name, aliases, recipient) => {
    expect(matchRecipient(noUei(name, aliases), award(recipient, 'AAAAAAAAAAAA')).result).toBe('probable')
  })

  it('never matches a blank recipient', () => {
    expect(matchRecipient(noUei('Ring'), award('')).result).toBe('reject')
    expect(matchRecipient(noUei(''), award('')).result).toBe('reject')
  })
})

describe('legalNameKey', () => {
  it.each([
    ['THE BOEING COMPANY', 'boeing'],
    ['CACI, INC. - FEDERAL', 'caci inc federal'],
    ['Leidos Holdings, Inc.', 'leidos holdings'],
    ['BAE SYSTEMS LAND & ARMAMENTS L.P.', 'bae systems land and armaments'],
    ['SIERRA NEVADA COMPANY, L.L.C.', 'sierra nevada'],
    ['Co', 'co'],
  ])('%s -> %s', (input, key) => expect(legalNameKey(input)).toBe(key))
})
