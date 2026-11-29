import { VerificationRequests } from '../envelope/income-verification/requests'
import { SourceIntake } from '../envelope/intake/sources'
import { NewHireReporting } from '../envelope/people/new-hire-reporting'
import type { Records } from '../envelope/records'
import { addDays } from '../envelope/workspace/schedules'
import { WorkspaceStore } from '../envelope/workspace/store'
import { companyEin, type DemoCompany } from './company'

export async function seedWorkerRecords(records: Records, sample: DemoCompany) {
  const { actor, shop, office, periodStart, periodEnd, payDate } = sample
  const person = await records.createPerson(actor, { name: 'Dani Reyes', locationId: shop.id })
  const store = new WorkspaceStore(records)
  const intake = new SourceIntake(store)
  const hireDate = addDays(periodStart, -7)
  const willow = {
    provider: 'willow', version: 0, sourceVersion: 1,
    sourcePersonId: 'af-demo-willow-dani-reyes', sourceApprovedBy: 'Sample Willow HR coordinator (fictional)',
  }
  const earningApprover = 'Sample shop foreperson (fictional)'

  await Promise.all([
    new NewHireReporting(store).save(actor, person.id, {
      eventType: 'hire', hireDate, state: 'NY', workState: 'NY',
      employeeFirstName: 'Dani', employeeLastName: 'Reyes', employeeSsn: '000000417',
      employeeAddress: '12 Sample Joinery Lane, Brooklyn, NY 11201',
      employerName: 'Alder & Finch Millwork LLC', employerFein: companyEin.replaceAll('-', ''),
      employerAddress: '48 Sample Millwork Way, Brooklyn, NY 11222',
      dependentHealthInsuranceAvailable: 'no', healthInsuranceEligibleOn: 'not-eligible',
    }),
    intake.save(actor, person.id, 'hris-event', {
      ...willow, type: 'rate',
      sourceEvidence: 'Fictional Willow pay change for workshop lead duties, with a proposed rate of $31.20 per hour.',
      export: {
        schema: 'envelope-willow-payroll@1', sourceId: 'af-demo-dani-shop-rate',
        effectiveDate: addDays(payDate, 3), values: { rateCents: 3120 },
      },
    }),
    intake.save(actor, person.id, 'hris-event', {
      ...willow, type: 'location',
      sourceEvidence: 'Fictional Willow location change assigning Dani to the Queens studio for finish mockups.',
      export: {
        schema: 'envelope-willow-payroll@1', sourceId: 'af-demo-dani-studio-location',
        effectiveDate: addDays(payDate, 10), values: { locationId: office.id },
      },
    }),
    intake.save(actor, person.id, 'source-earning', {
      provider: 'gauge', version: 0, sourceVersion: 1, sourcePersonId: 'af-demo-gauge-dani-reyes',
      sourceApprovedBy: earningApprover,
      sourceEvidence: 'Fictional Gauge job record for the Jackson Avenue installation punch list. The $165 job earning awaits local payroll review.',
      export: {
        schema: 'envelope-job-earning@1', sourceId: 'af-demo-dani-jackson-install',
        effectiveDate: periodEnd, status: 'approved', currency: 'USD', paymentState: 'unpaid',
        amountCents: 16500, jobId: 'AF-JACKSON-AVENUE', approvedBy: earningApprover, earningType: 'job',
      },
    }),
    new VerificationRequests(store).income(actor, person.id, {
      id: 'af-demo-dani-payroll-register', version: 0, from: hireDate, through: addDays(periodStart, -1),
      grossCents: 118400, sourceRef: 'AF-DEMO-417 · Prior workshop payroll register',
      evidence: 'Fictional payroll register excerpt for 40 regular hours at $29.60, retained for review of this sample wage period.',
    }),
  ])
}
