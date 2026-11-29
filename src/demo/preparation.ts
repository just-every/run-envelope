import type { Records } from '../envelope/records'
import { Journals } from '../envelope/accounting/journals'
import { Automation } from '../envelope/automation/work'
import { LeaveLedger } from '../envelope/leave/ledger'
import { Allocations } from '../envelope/workspace/allocations'
import { PayItems } from '../envelope/workspace/pay-items'
import { RunInputs } from '../envelope/workspace/run-input'
import { RunApprovals } from '../envelope/workspace/run-approvals'
import { Schedules, addDays } from '../envelope/workspace/schedules'
import { WorkspaceStore, type Kind } from '../envelope/workspace/store'
import type { DemoCompany } from './company'

export async function seedPreparation(records: Records, sample: DemoCompany) {
  const { actor, people, periodStart, periodEnd, payDate, effectiveDate } = sample
  const store = new WorkspaceStore(records)
  const pay = new PayItems(store)
  const allocations = new Allocations(store)
  const groupId = 'weekly-shop-and-studio'
  const employmentThrough = addDays(periodEnd, 365)
  const workDays = [0, 1, 2, 3, 4].map(offset => addDays(periodStart, offset))
  const weekly = { periodStart, periodEnd, payDate, frequency: 'weekly' }

  // This fictional company already has a crew roster and base rates. The new
  // schedule, allowance, run and review policy remain waiting for the visitor.
  async function retainExistingSetup(kind: Kind, id: string, personId?: string) {
    const { version, reviewToken } = await store.review(actor, kind, id, personId)
    await store.decide(actor, kind, id, { version, reviewToken }, personId)
  }

  await pay.group(actor, { id: groupId, version: 0, name: 'Weekly shop and studio crew', people: people.map(p => p.id) })
  await retainExistingSetup('group', groupId)
  await pay.change(actor, {
    id: 'opening-hourly-terms', version: 0, groupId, name: 'Existing hourly terms', effectiveDate,
    items: people.map(p => ({
      personId: p.id, personVersion: p.version, rateCents: p.hourlyCents,
      basis: 'hourly', employmentFrom: effectiveDate, employmentThrough, unpaidDates: [],
    })),
  })
  await retainExistingSetup('pay-change', 'opening-hourly-terms')

  for (const [index, person] of people.entries()) {
    await allocations.save(actor, person.id, 'residence', {
      id: `residence-${index + 1}`, version: 0, from: effectiveDate, through: employmentThrough,
      state: 'NY', locality: person.locality, evidence: 'Employee work and residence declaration',
    })
    for (const [dayIndex, day] of workDays.entries()) {
      const minutes = index === 1 && dayIndex === 4 ? 360 : 480
      await allocations.save(actor, person.id, 'work', {
        id: `shop-time-${index + 1}-${dayIndex + 1}`, version: 0, day, minutes,
        earnedCents: person.hourlyCents * minutes / 60, state: 'NY', locality: person.locality,
        officeState: 'NY', nyReason: 'not-applicable', site: 'employer-worksite',
        sourceRef: `Workshop timecard · ${person.name} · ${day}`,
      })
    }
  }

  const leave = await new LeaveLedger(store).open(actor, people[0].id, {
    bucket: 'pto', owner: 'payroll', hireDate: effectiveDate, effectiveDate, openingMinutes: 1440,
    capMinutes: 4800, carryoverMinutes: 2400, tiers: [{ years: 0, earnedMinutes: 60, workedMinutes: 2400 }],
    policyEvidence: 'Alder & Finch sample handbook · vacation benefit',
  })
  await retainExistingSetup('leave-account', leave.id, people[0].id)
  await new Schedules(store).save(actor, {
    id: 'workshop-fridays', version: 0, personId: people[0].id, name: 'Workshop weekly · Friday payday',
    ...weekly, timeZone: 'America/New_York', holidayPolicy: 'later', occupation: 'manual', workState: 'NY',
  })
  await pay.item(actor, {
    id: 'installation-allowance', version: 0, groupId, name: 'On-site installation allowance',
    amountCents: 4500, taxCode: 'w2-cash-earning', effectiveDate: addDays(periodEnd, 1), recurring: false,
  })
  await new RunApprovals(store, pay).savePolicy(actor, {
    id: 'two-person-review', version: 0, name: 'Second review for larger payrolls', secondApprovalAtCents: 500000,
  })
  await new RunInputs(store).save(actor, {
    id: 'next-workshop-week', version: 0, groupId, periodStart: addDays(periodStart, 7), periodEnd: addDays(periodEnd, 7),
    rows: people.map((person, index) => ({
      rowId: `monday-${index + 1}`, personId: person.id, day: addDays(periodStart, 7),
      code: 'hours', state: 'NY', minutes: 480, sourceRef: `Monday timecard · ${person.name}`,
    })),
  })
  const run = await pay.preview(actor, { id: 'workshop-earnings', version: 0, groupId, ...weekly }, true)
  await seedAccounting(store, sample, run.preview.taxableCashCents)
  await new Automation(store).save(actor, {
    id: 'weekly-hours-review', version: 0, name: 'Workshop weekly hours review', groupId,
    periodStart: addDays(periodStart, 7), periodEnd: addDays(periodEnd, 7), payDate: addDays(payDate, 7),
    prepareAt: `${addDays(periodEnd, 8)}T15:00:00Z`, cutoff: `${addDays(payDate, 6)}T20:00:00Z`,
    approver: 'Marisol Vega', backup: 'Nina Park', duty: 'Reconcile installation timecards before review',
  })
}

async function seedAccounting(store: WorkspaceStore, { actor, payDate }: DemoCompany, wages: number) {
  const accounting = new Journals(store)
  const connectionId = 'workshop-ledger'
  await accounting.saveConnection(actor, {
    id: connectionId, version: 0, name: 'Workshop general ledger', ledger: 'Pantry',
    ledgerUrl: 'https://example.com/alder-finch/ledger', repairOwner: 'Nina Park', enabled: true,
    accounts: {
      wages: '6000 Payroll wages', reimbursements: '6080 Staff reimbursements', 'employer-tax': '6010 Payroll tax expense',
      'net-funding': '2100 Payroll payable', 'tax-funding': '2110 Payroll taxes payable', deductions: '2120 Deductions payable',
    },
  })
  await accounting.prepare(actor, {
    id: 'workshop-journal', version: 0, connectionId, runId: 'workshop-earnings', runVersion: 1,
    postingDate: payDate, proposedEmployeeTaxCents: 47000, proposedEmployerTaxCents: 25000,
    splits: [{ component: 'wages', amountCents: wages, department: 'Production', class: 'Custom millwork', location: 'NY', job: 'Brooklyn fit-out' }],
  }, true)
}
