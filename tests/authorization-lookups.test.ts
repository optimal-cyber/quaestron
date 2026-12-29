import { beforeAll, describe, expect, it } from 'vitest'
import { prisma } from '@/lib/db'
import { buildDossier } from '@/lib/vendor/build-dossier'
import { buildCrosswalk } from '@/lib/compliance/crosswalk'
import { syncVendor } from '@/lib/vendor/sync-vendor'

/** Ring's page listed RingCentral's and others' authorizations as its own. */
let ring = '', central = ''
const soon = new Date(Date.now() + 30 * 864e5)

beforeAll(async () => {
  ring = (await prisma.entity.create({ data: { name: 'Ring', slug: 'authz-ring', type: 'AI_ML' } })).id
  central = (await prisma.entity.create({ data: { name: 'RingCentral', slug: 'authz-ringcentral', type: 'CLOUD_INFRA' } })).id
  await prisma.fedrampAuthorization.create({ data: { packageId: 'AZ1', csoName: 'RingCentral Gov', cspName: 'RingCentral', status: 'Authorized', expirationDate: soon, entityId: central } })
  await prisma.fedrampAuthorization.create({ data: { packageId: 'AZ2', csoName: 'Unlinked', cspName: 'Springboard Ring', status: 'Authorized', expirationDate: soon } })
  await prisma.dodProvisionalAuth.create({ data: { csoName: 'Keyring', cspName: 'Keyring Ring Corp', impactLevel: 'IL4', paExpiration: soon } })
})

describe('authorizations are looked up by entityId only', () => {
  it('dossier', async () => {
    expect((await buildDossier(ring))!.responsibility.activeAuthorizations).toBe(0)
    expect((await buildDossier(central))!.authorizations.fedramp.map((f) => f.csoName)).toEqual(['RingCentral Gov'])
  })
  it('crosswalk', async () => {
    const x = JSON.stringify(await buildCrosswalk('authz-ring'))
    expect(x).not.toContain('Unlinked')
    expect(x).not.toContain('Keyring')
  })
  it('expiring-authorization flag', async () => {
    expect((await syncVendor({ name: 'Ring', force: true })).riskFlags).not.toContain('EXPIRING_AUTH')
    expect((await syncVendor({ name: 'RingCentral', force: true })).riskFlags).toContain('EXPIRING_AUTH')
  })
})
