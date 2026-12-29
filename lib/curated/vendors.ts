/**
 * Vendors added by hand because no feed creates them. Applied by
 * `npm run repair:awards`; an existing row with the slug or UEI is left alone.
 */
export interface CuratedVendor {
  slug: string
  name: string
  type: string
  description: string
  city: string | null
  website: string | null
  uei?: string
  cageCode?: string
  /** Facts read from a SAM.gov registration. No street address: it can be a home. */
  sam?: { legalName: string; status: string; expires: string; readOn: string }
  sources: { url: string; title: string; domain: string }[]
}

export const CURATED_VENDORS: CuratedVendor[] = [
  {
    slug: 'optimal-llc',
    name: 'Optimal, LLC',
    type: 'CYBER_INTEL',
    description:
      'Optimal, LLC provides AI infrastructure, AI threat detection and software supply-chain security for defense programs and critical infrastructure.',
    city: 'Tampa, FL',
    website: 'https://gooptimal.io',
    // USAspending lists an unrelated "OPTIMAL LLC" (E431NNBF1755). Match on UEI only.
    uei: 'TYMSGKDF2K48',
    cageCode: '14HQ0',
    sam: { legalName: 'Optimal, LLC', status: 'Active', expires: '2027-09-29', readOn: '2026-12-29' },
    sources: [
      { url: 'https://sam.gov', title: 'SAM.gov registration, UEI TYMSGKDF2K48', domain: 'sam.gov' },
      { url: 'https://gooptimal.io', title: 'Optimal, LLC', domain: 'gooptimal.io' },
    ],
  },
  // The awards of these two sat on "Boeing HorizonX Ventures" and "Microsoft
  // Accelerator London", because the operating companies had no record.
  {
    slug: 'boeing',
    name: 'Boeing',
    type: 'DEFENSE_PRIME',
    description: 'The Boeing Company builds military and commercial aircraft, satellites, weapons and space systems.',
    city: 'Arlington, VA',
    website: 'https://www.boeing.com',
    sources: [{ url: 'https://www.boeing.com', title: 'The Boeing Company', domain: 'boeing.com' }],
  },
  {
    slug: 'microsoft',
    name: 'Microsoft',
    type: 'CLOUD_INFRA',
    description: 'Microsoft Corporation provides cloud services, software and AI, including Azure Government.',
    city: 'Redmond, WA',
    website: 'https://www.microsoft.com',
    sources: [{ url: 'https://www.microsoft.com', title: 'Microsoft Corporation', domain: 'microsoft.com' }],
  },
]
