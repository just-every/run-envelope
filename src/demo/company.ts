import type { Records } from '../envelope/records'
import { CompanySetup } from '../envelope/setup'
import { addDays } from '../envelope/workspace/schedules'

export const companyName = 'Alder & Finch Millwork'
export const companyEin = '00-0001286'

export async function seedCompany(records: Records, now: Date) {
  const periodStart = addDays(now.toISOString().slice(0, 10), -7 - (now.getUTCDay() + 6) % 7)
  const periodEnd = addDays(periodStart, 6)
  const payDate = addDays(periodEnd, 5)
  const effectiveDate = addDays(periodStart, -90)
  const company = await records.createCompany({ name: companyName, ein: companyEin })
  const actor = await records.actor(company.id)
  const [shop, office] = await Promise.all([
    records.createLocation(actor, { name: 'Brooklyn Workshop', state: 'NY' }),
    records.createLocation(actor, { name: 'Queens Design Studio', state: 'NY' }),
  ])
  const staff = [
    { name: 'Marisol Vega', locationId: shop.id, locality: 'Brooklyn', hourlyCents: 3150 },
    { name: 'Eli Brooks', locationId: shop.id, locality: 'Brooklyn', hourlyCents: 2680 },
    { name: 'Nina Park', locationId: office.id, locality: 'Queens', hourlyCents: 3400 },
  ]
  const people = await Promise.all(staff.map(async member => {
    const person = await records.createPerson(actor, member)
    await records.proposeRate(actor, person.id, {
      version: person.version, hourlyCents: member.hourlyCents, effectiveDate,
    })
    return { ...person, locality: member.locality, hourlyCents: member.hourlyCents }
  }))

  const setup = new CompanySetup(records)
  await setup.saveProfile(actor, {
    version: 0, effectiveDate, legalName: 'Alder & Finch Millwork LLC', dbaName: companyName,
    address: 'Alder & Finch Workshop, Brooklyn, NY', responsibleContact: 'Marisol Vega',
    depositSchedule: 'agency-assigned', lookbackStart: effectiveDate, lookbackEnd: periodStart,
    reportingAgentElection: 'not-elected', bankAuthorization: 'missing',
    sourceUrl: 'https://example.com/alder-finch/company-profile',
    sourceTitle: 'Alder & Finch sample company profile', sourceDate: effectiveDate,
  })
  await setup.saveJurisdiction(actor, {
    version: 0, effectiveDate, code: 'NY-WITHHOLDING', kind: 'withholding', state: 'NY',
    agency: 'New York State Department of Taxation and Finance', registrationStatus: 'pending',
    rate: '0', rateBasis: 'official-table', wageBaseCents: 0, depositFrequency: 'agency-assigned',
    returnFrequency: 'quarterly', hoursMethod: 'not-applicable', authority: 'missing',
    sourceUrl: 'https://example.com/alder-finch/ny-registration',
    sourceTitle: 'Alder & Finch sample registration checklist', sourceDate: effectiveDate,
  })

  return { actor, shop, office, people, effectiveDate, periodStart, periodEnd, payDate }
}
export type DemoCompany = Awaited<ReturnType<typeof seedCompany>>
