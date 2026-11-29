import { ClaimsRecords } from '../envelope/claims/records'
import { FirmWork } from '../envelope/firm/work'
import { IndustryRecords } from '../envelope/industry/records'
import { Notices } from '../envelope/notices'
import { HrisHires } from '../envelope/people/hris-hires'
import type { Records } from '../envelope/records'
import { addDays } from '../envelope/workspace/schedules'
import { digest, WorkspaceStore } from '../envelope/workspace/store'
import { companyEin, type DemoCompany } from './company'

const timeZone = 'America/New_York'

async function seedNotices(records: Records, { actor, shop, office, payDate }: DemoCompany) {
  const notices = new Notices(records)
  const work = new FirmWork(records)
  const items = [
    {
      locationId: shop.id,
      reference: 'Payroll deposit inquiry · AF-201',
      body: 'Fictional sample notice. The workshop deposit inquiry asks Alder & Finch to reconcile its payroll register against the recorded deposit date and amount.',
      title: 'Reconcile the workshop payroll deposit',
      details: 'Compare the workshop payroll register with the deposit record and list any differences for review.',
      dueDate: addDays(payDate, 6),
    },
    {
      locationId: office.id,
      reference: 'Withholding address inquiry · AF-202',
      body: 'Fictional sample notice. Please check whether the withholding account still lists the former mailing address for the Queens design studio.',
      title: 'Check the Queens studio mailing address',
      details: 'Compare the company mailing address with the address on the withholding account before drafting a reply.',
      dueDate: addDays(payDate, 9),
    },
  ]
  await Promise.all(items.map(async ({ locationId, reference, body, title, details, dueDate }) => {
    const notice = await notices.create(actor, { locationId, reference, body })
    await work.save(actor, {
      workKind: 'notice', sourceKind: 'notice', sourceId: notice.id, sourceVersion: 1,
      title, details, dueDate, dueTime: '16:00', timeZone,
      evidenceRef: `Retained sample notice ${reference}`, assigneeId: actor.session.operator.id,
    })
  }))
}

async function seedClaim(store: WorkspaceStore, { actor, periodEnd, payDate }: DemoCompany) {
  const requestId = 'AF-DEMO-301'
  const claimantName = 'Robin Mercer'
  const dueOn = addDays(payDate, 8)
  const source = [
    'FICTIONAL SAMPLE - UNEMPLOYMENT SEPARATION REQUEST',
    `Sample reference: ${requestId}`,
    `Employer: Alder & Finch Millwork LLC (${companyEin})`,
    `Claimant: ${claimantName}`,
    `Issued: ${periodEnd}. Response due: ${dueOn}.`,
    'A former finish carpenter reports a temporary layoff after the Jackson Avenue installation. Verify the last workday, recorded wages and employer mandate before preparing any response.',
  ].join('\n')
  const sourceSha256 = await digest(source)
  await new ClaimsRecords(store).importRequest(actor, {
    request: {
      exchange: 'separation', requestId, agency: 'New York Department of Labor (sample)',
      state: 'NY', employerEin: companyEin, stateEmployerId: 'AF-NY-SAMPLE',
      claimantName, claimantIdentifier: '000000301', claimantStatedReason: 'Temporary Layoff',
      issuedOn: periodEnd, dueOn, deadlineAt: `${dueOn}T20:00:00.000Z`, timeZone,
      sourceRef: 'Fictional sample separation request AF-DEMO-301', sourceSha256,
    },
    representativeId: actor.session.operator.id,
    escalationAt: `${addDays(dueOn, -2)}T16:00:00.000Z`,
    artifacts: [{
      id: 'af-demo-separation-request', name: 'af-demo-separation-request.txt', mediaType: 'text/plain',
      contentBase64: btoa(source), sha256: sourceSha256,
    }],
  })
}

export async function seedCasework(records: Records, sample: DemoCompany) {
  const { actor, shop, people, payDate } = sample
  const store = new WorkspaceStore(records)
  const worker = people[0]
  const year = payDate.slice(0, 4)
  await Promise.all([
    seedNotices(records, sample),
    seedClaim(store, sample),
    new HrisHires(store).save(actor, {
      provider: 'willow', version: 0, sourceVersion: 1, sourcePersonId: 'af-demo-willow-sam-torres',
      sourceApprovedBy: 'Sample Willow HR coordinator (fictional)',
      sourceEvidence: 'Fictional Willow source export for a new workshop apprentice. The local payroll mapping awaits review.',
      export: {
        schema: 'envelope-willow-payroll@1', sourceId: 'af-demo-shop-apprentice',
        effectiveDate: addDays(payDate, 3), values: { name: 'Sam Torres', locationId: shop.id },
      },
    }),
    new IndustryRecords(store).save(actor, worker.id, {
      version: 0, effectiveFrom: `${year}-01-01`, effectiveThrough: `${year}-12-31`,
      facts: {
        employerKind: 'business', entityType: 'partnership', workerRole: 'employee',
        workKind: 'nonagricultural', seasonal: false, taxResidency: 'resident', claims: [],
      },
      w4: {
        version: '2020_or_later', filingStatus: 'single', step2Checked: false, step3AnnualCreditsCents: 0,
        step4aOtherIncomeCents: 0, step4bDeductionsCents: 0, step4cExtraWithholdingCents: 0,
      },
      evidenceTitle: 'Workshop employee classification and W-4', evidenceIssuer: 'Alder & Finch sample payroll desk',
      evidenceReference: 'AF-DEMO-CLASSIFICATION',
      evidenceText: 'Fictional workshop personnel record for an hourly resident employee with no special federal tax treatment. Classification and withholding election await review.',
    }),
  ])
}
