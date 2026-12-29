import { describe, expect, it } from 'vitest'
import { mapRecord, parseBusinessSize, pickSamRecord } from './sam'

const rec = (over: object = {}) => ({
  entityRegistration: { ueiSAM: 'TYMSGKDF2K48', legalBusinessName: 'Optimal, LLC', cageCode: '14HQ0', registrationStatus: 'Active', registrationExpirationDate: '2027-09-29', ...over },
  coreData: { businessTypes: { businessTypeList: [{ businessTypeCode: 'QF', businessTypeDesc: 'Service-Disabled Veteran-Owned Business' }] } },
})

describe('SAM v3 field names', () => {
  it('reads registrationStatus and businessTypeDesc', () => {
    const e = mapRecord(rec() as never)
    expect(e.activeRegistrationStatus).toBe('Active')
    expect(e.businessTypes?.businessTypeList?.[0].businessTypeDescription).toBe('Service-Disabled Veteran-Owned Business')
    expect(parseBusinessSize(e).setAsides).toContain('SDVOSB')
  })
})

describe('pickSamRecord', () => {
  const other = mapRecord(rec({ ueiSAM: 'E431NNBF1755', legalBusinessName: 'Optimal Solutions Inc.', cageCode: 'XXXXX' }) as never)
  const ours = mapRecord(rec() as never)
  it('does not take the first hit', () => {
    expect(pickSamRecord({ name: 'Optimal, LLC', aliases: [] }, [other, ours])?.ueiSAM).toBe('TYMSGKDF2K48')
    expect(pickSamRecord({ name: 'Optimal, LLC', aliases: [] }, [other])).toBeNull()
  })
  it('requires the known UEI or CAGE when there is one', () => {
    expect(pickSamRecord({ name: 'Optimal, LLC', aliases: [], uei: 'TYMSGKDF2K48' }, [other])).toBeNull()
    expect(pickSamRecord({ name: 'Whatever', aliases: [], cageCode: '14HQ0' }, [other, ours])?.ueiSAM).toBe('TYMSGKDF2K48')
  })
  it('refuses two different registrants with the same legal name', () => {
    const twin = mapRecord(rec({ ueiSAM: 'E431NNBF1755', cageCode: null }) as never)
    expect(pickSamRecord({ name: 'Optimal LLC', aliases: [] }, [ours, twin])).toBeNull()
  })
})
