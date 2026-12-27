import type { Session } from '../../modules/operator-auth/index.mjs'
import type { Actor } from '../access'
import type { Company, Input, Person } from '../records'
import {
  page,
  Card,
  Field,
  Hidden,
  Submit,
  Select,
  companyPath,
} from '../pages'
import type { Revision } from '../workspace/store'
import { providerSubmission } from './provider-input'
import {
  intakeColumns,
  intakeCodes,
  type IntakeGridError,
  type IntakeLine,
  type RunInput,
  type RunIntake,
} from './run-input'

type Preview = Awaited<ReturnType<RunIntake['preview']>>
type PreviewCell = Preview['cells'][number]
const timeRow = (row: Pick<IntakeLine, 'code'>) =>
  row.code === 'regular' || row.code.endsWith('assessment-hours')
const timeRowsByDay = (entries: IntakeLine[]) =>
  entries.filter(timeRow).sort((a, b) => a.day.localeCompare(b.day))

function changeReason(cell?: PreviewCell) {
  if (!cell) return 'omitted, kept the saved value'
  if (cell.status === 'create') return 'new entry'
  if (cell.blank) return 'blank kept the saved value'
  if (cell.status === 'unchanged') return 'unchanged'
  return cell.after === 0 ? 'replaced with explicit zero' : 'changed'
}

function Minutes({
  entries, people, cells, previous,
}: {
  entries: IntakeLine[]
  people: Person[]
  cells?: Preview['cells']
  previous?: IntakeLine[]
}) {
  const times = timeRowsByDay(entries)
  if (!times.length) return null
  const changes = new Map(cells?.filter((c) => c.field === 'minutes').map((c) => [c.sourceId, c]))
  const prior = new Map(previous?.map((row) => [row.sourceId, row.minutes]))
  return (
    <div className="field">
      <h3>{times.length} time {times.length === 1 ? 'entry' : 'entries'} in this draft</h3>
      {times.map((row) => {
        const cell = changes.get(row.sourceId)
        const before = cell?.before ?? prior.get(row.sourceId)
        return (
          <p key={row.sourceId}>
            <strong>{row.day} · ID {row.sourceId}</strong> ·{' '}
            {people.find((p) => p.id === row.personId)?.name} · {row.code} · week {row.workweek}
            {row.riskClass && <> · class {row.riskClass}</>}
            {row.job && <> · job {row.job}</>}
            {row.sourceRow && <> · original sheet row {row.sourceRow}</>}
            {cell?.address && <> · incoming {cell.address}</>}
            <br />
            {before !== undefined && before !== row.minutes && <>{before} → </>}
            <strong>{row.minutes} minutes</strong>
            {cells && ' · ' + changeReason(cell)}
          </p>
        )
      })}
    </div>
  )
}

function OtherChanges({ preview, people }: { preview: Preview; people: Person[] }) {
  const visible: PreviewCell[] = []
  const newTimeFields: PreviewCell[] = []
  for (const cell of preview.cells) {
    if (cell.status === 'unchanged') continue
    const time = !preview.data.providerCapture && timeRow(cell)
    if (time && cell.field === 'minutes') continue
    if (time && cell.status === 'create') newTimeFields.push(cell)
    else visible.push(cell)
  }
  const describe = (cell: PreviewCell) => (
    <p key={cell.sourceId + ':' + cell.field}>
      {cell.sourceId} · {people.find((p) => p.id === cell.personId)?.name} ·{' '}
      {cell.workweek} · {cell.code} · {cell.field}:{' '}
      {cell.before === null ? 'new' : String(cell.before)} →{' '}
      {String(cell.after)} ({cell.status})
    </p>
  )
  return (
    <>
      {visible.map(describe)}
      {newTimeFields.length > 0 && (
        <details>
          <summary>Inspect all other cells on new time entries</summary>
          {newTimeFields.map(describe)}
        </details>
      )}
    </>
  )
}

export function runIntakePage(
  session: Session,
  companies: Company[],
  actor: Actor,
  people: Person[],
  rows: Revision<RunInput>[],
  preview?: Preview,
  review?: Revision<RunInput> & { reviewToken: string },
  input?: Input,
  issues?: IntakeGridError['issues']
) {
  const base = companyPath(actor.company) + '/pay-settings/intake'
  const entered = (name: string, fallback = '') =>
    typeof input?.[name] === 'string' ? input[name] as string : fallback
  const customMapping = intakeColumns.some((key) => entered('map.' + key, key) !== key)
  const latest = new Map<string, Revision<RunInput>>()
  for (const row of rows)
    if ((latest.get(row.id)?.version ?? 0) < row.version) latest.set(row.id, row)
  const timeDrafts = new Set([...latest.values()].filter((row) =>
    !row.data.providerCapture && !row.approvedBy && !row.withdrawnBy && row.data.rows.some(timeRow)
  ))
  return page(
    session,
    'Run hours and earnings',
    companies,
    actor.company,
    <div className="field evidence-text">
      {issues && (
        <Card title="Fix these cells before previewing">
          <div role="alert">
            <p>Run {entered('id')} · source {entered('namespace')} · version {entered('version')}</p>
            <p>Nothing was saved. Check the source, correct the entries and preview again.</p>
            <ul>
              {issues.map((issue, i) => (
                <li key={i}>
                  <strong>{issue.location}{issue.sourceId && ' · ID ' + issue.sourceId}</strong>
                  {' '}{issue.message}
                </li>
              ))}
            </ul>
            {input?.fileBytes instanceof Uint8Array && <p>Select the corrected file again below.</p>}
          </div>
        </Card>
      )}
      {preview && (
        <Card title="Exact changes before applying">
          <p>
            Run {preview.id} · source {preview.data.namespace} · previous version {preview.version} ·{' '}
            {preview.unchanged
              ? 'Unchanged; replay creates no new earnings'
              : 'Review these source changes'}
          </p>
          {!preview.data.providerCapture && (
            <>
              {!preview.unchanged && (
                <p>This preview is unsaved. {preview.version > 0
                  ? 'Reopening the run brings back the last saved version.'
                  : 'Keep your source file until you save this draft.'}</p>
              )}
              <Minutes entries={preview.data.rows} people={people} cells={preview.cells} />
            </>
          )}
          <OtherChanges preview={preview} people={people} />
          <p>
            {preview.cells.filter((c) => c.status === 'unchanged').length}{' '}
            unchanged cells. File digest:{' '}
            {preview.data.fileDigest || 'manual entry'}.
          </p>
          <form method="post" action={base + '/apply'}>
            <Hidden name="id" value={preview.id} />
            <Hidden name="version" value={preview.version} />
            <Hidden name="namespace" value={preview.data.namespace} />
            {preview.data.providerCapture ? <Hidden name="providerCapture" value={JSON.stringify(providerSubmission(preview.data.providerCapture))} /> : <Hidden name="rows" value={JSON.stringify(preview.data.rows)} />}
            <Hidden name="fileDigest" value={preview.data.fileDigest} />
            <Hidden name="format" value={preview.data.format} />
            <Hidden name="digest" value={preview.digest} />
            <Submit primary>Apply these exact changes</Submit>
          </form>
        </Card>
      )}
      <Card title="Prepare one exact run">
        <p>
          <a href={companyPath(actor.company) + '/pay-settings'}>
            Payroll preparation
          </a>
        </p>
        <p>
          Keep the same run ID, source name and source row IDs for corrections.
          A blank cell or an omitted row keeps the saved value. Enter 0 to replace it with zero.
          Use numeric minutes, such as 90 for an hour and a half. Cash tips are already
          held by the worker. Paycheck tips add new cash. Preparation and review
          send no money.
        </p>
        {timeDrafts.size > 0 && <p><a href="#saved-inputs">Check saved entries or correct minutes</a></p>}
        <p>
          {['csv', 'xls', 'xlsx'].map((format) => (
            <span key={format}>
              <a href={base + '/template?format=' + format}>
                Download {format.toUpperCase()} template
              </a>
              {' · '}
            </span>
          ))}
        </p>
        <form
          className="field"
          method="post"
          encType={['multipart', 'form-data'].join('/')}
          action={base + '/preview'}
        >
          <Field name="id" label="Run ID" value={entered('id')} />
          <Field
            name="version"
            label="Current intake version (0 for new)"
            type="number"
            value={entered('version', '0')}
          />
          <Field
            name="namespace"
            label="Source name for manual or spreadsheet intake"
            value={entered('namespace')}
            required={false}
          />
          <label className="field">
            <span>Upload completed template</span>
            <input name="file" type="file" accept=".csv,.xls,.xlsx" />
          </label>
          <details open={customMapping || issues?.some((i) => i.code === 'intake_column_mapping_required')}>
            <summary>Map spreadsheet columns</summary>
            <div className="field">
              {intakeColumns.map((key) => (
                <Field
                  key={key}
                  name={'map.' + key}
                  label={
                    'Uploaded column for ' +
                    {
                      sourceId: 'source row',
                      personId: 'worker ID',
                      day: 'earning date',
                      workweek: 'workweek start',
                      code: 'earning code',
                      minutes: 'minutes',
                      amountCents: 'amount in cents',
                      settlement: 'tip settlement',
                      evidence: 'approval evidence',
                      state: 'state',
                      riskClass: 'risk class',
                      job: 'job allocation',
                    }[key]
                  }
                  value={entered('map.' + key, key)}
                />
              ))}
            </div>
          </details>
          <label className="field">
            <span>Or paste template CSV</span>
            <textarea name="csv" rows={4} defaultValue={entered('csv')} />
          </label>
          <p>
            Or enter up to three source rows below. Amounts are cents; minutes
            may be fractional. Each row needs its actual workweek start and
            retained approval evidence.
          </p>
          {[0, 1, 2].map((i) => (
            <details key={i} open={intakeColumns.some((key) => entered(`row${i}.${key}`))}>
              <summary>Manual row {i + 1}</summary>
              <div className="field">
                <Field
                  name={`row${i}.sourceId`}
                  label="Stable source row ID"
                  value={entered(`row${i}.sourceId`)}
                  required={false}
                />
                <label className="field">
                  <span>Worker</span>
                  <select name={`row${i}.personId`} defaultValue={entered(`row${i}.personId`)}>
                    <option value="">Choose worker</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <Field
                  name={`row${i}.day`}
                  label="Work or earning date"
                  value={entered(`row${i}.day`)}
                  type="date"
                  required={false}
                />
                <Field
                  name={`row${i}.workweek`}
                  label="Actual workweek starts"
                  value={entered(`row${i}.workweek`)}
                  type="date"
                  required={false}
                />
                <Select
                  name={`row${i}.code`}
                  label="Earning code"
                  choices={['', ...intakeCodes]}
                  labels={['Keep existing or use regular for new rows', ...intakeCodes]}
                  value={entered(`row${i}.code`)}
                />
                <label className="field">
                  <span>Minutes</span>
                  <input name={`row${i}.minutes`} inputMode="decimal" defaultValue={entered(`row${i}.minutes`)} />
                </label>
                <Field
                  name={`row${i}.amountCents`}
                  label="Amount in cents"
                  value={entered(`row${i}.amountCents`)}
                  type="number"
                  required={false}
                />
                <Select
                  name={`row${i}.settlement`}
                  label="Settlement (tips or unpaid service charges)"
                  choices={['', 'cash', 'paycheck']}
                  value={entered(`row${i}.settlement`)}
                />
                <Field
                  name={`row${i}.evidence`}
                  label="Source approval or settlement evidence"
                  value={entered(`row${i}.evidence`)}
                  required={false}
                />
                <Field name={`row${i}.job`} label="Reviewed job allocation" value={entered(`row${i}.job`)} required={false} />
                <Field
                  name={`row${i}.state`}
                  label="Assessment state (WA or OR)"
                  value={entered(`row${i}.state`)}
                  required={false}
                />
                <Field
                  name={`row${i}.riskClass`}
                  label="WA risk class"
                  value={entered(`row${i}.riskClass`)}
                  required={false}
                />
              </div>
            </details>
          ))}
<details>
            <summary>Import reviewed provider data</summary>
            <p>Paste a reviewed Lanyard, Deputy, Homebase, When I Work, 7shifts, QuickBooks Time, Clockify, Toast, Square or Clover capture. Its source workplace supplies the source name. Exact review is still required; use the documented provider format.</p>
            <label className="field"><span>Reviewed source data (JSON)</span><textarea name="providerCapture" rows={4} /></label>
          </details>
          <Submit primary={!preview}>Preview exact cell changes</Submit>
        </form>
      </Card>
      {review && (
        <Card title="Review exact intake version">
          <p>
            Run {review.id} · v{review.version} · source {review.data.namespace}
            . Review makes these inputs available to an earnings preview; it
            does not approve or pay payroll.
          </p>
          {review.data.rows.map((r) => (
            <p key={r.sourceId}>
              {r.sourceId} · {people.find((p) => p.id === r.personId)?.name} ·{' '}
              {r.day} · week {r.workweek} · {r.code} · {r.minutes} minutes ·{' '}
              {r.amountCents} cents · {r.settlement || 'no settlement'} · job {r.job || 'unassigned'} ·{' '}
              {r.evidence}
            </p>
          ))}
          <form method="post" action={base + '/' + review.id + '/approve'}>
            <Hidden name="version" value={review.version} />
            <Hidden name="reviewToken" value={review.reviewToken} />
            <Submit primary>Approve exact intake version</Submit>
          </form>
        </Card>
      )}
      <Card title={<span id="saved-inputs">Retained source versions</span>}>
        {!rows.length && <p>No intake recorded.</p>}
        {rows.map((row) => (
          <article key={row.id + ':' + row.version}>
            <h3>
              Run {row.id} · v{row.version}
            </h3>
            <p>
              {row.data.providerCapture && <span style={{overflowWrap: 'anywhere'}}>{String(row.data.providerCapture.provider)} · reviewed capture · digest {String(row.data.providerCapture.sourceDigest)} · </span>}
              {row.data.rows.length} rows · source {row.data.namespace} ·{' '}
              {row.withdrawnBy
                ? 'Withdrawn'
                : row.approvedBy
                  ? 'Reviewed'
                  : 'Needs exact review'}{' '}
              · entered by {row.data.editorName}
            </p>
            {timeDrafts.has(row) && (
              <form className="field" method="post" action={base + '/preview'}>
                <details>
                  <summary>Check saved minutes for {row.id} · v{row.version}</summary>
                  <Minutes
                    entries={row.data.rows}
                    people={people}
                    previous={rows.find((r) => r.id === row.id && r.version === row.version - 1)?.data.rows}
                  />
                </details>
                <Hidden name="id" value={row.id} />
                <Hidden name="version" value={row.version} />
                <Hidden name="namespace" value={row.data.namespace} />
                <label className="field">
                  <span>Source row to correct</span>
                  <select name="row0.sourceId" defaultValue="" required>
                    <option value="">Choose a saved entry</option>
                    {timeRowsByDay(row.data.rows).map((r) => (
                      <option key={r.sourceId} value={r.sourceId}>
                        {r.sourceRow ? `Row ${r.sourceRow} · ` : ''}
                        {r.sourceId} · {r.minutes} min · {r.day}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Replacement minutes</span>
                  <input name="row0.minutes" inputMode="decimal" required />
                </label>
                <p>Enter the new total for this row, even if it’s 0. Previewing doesn’t save changes.</p>
                <Submit>Preview minutes correction</Submit>
              </form>
            )}
            {!row.approvedBy && !row.withdrawnBy && row.sourcesCurrent && (
              <p>
                <a href={base + '/' + row.id + '/review'}>
                  Review this exact intake
                </a>
              </p>
            )}
            {row.approvedBy && !row.withdrawnBy && (
              <form method="post" action={base + '/' + row.id + '/withdraw'}>
                <Hidden name="version" value={row.version} />
                <Submit>Withdraw source approval</Submit>
              </form>
            )}
          </article>
        ))}
      </Card>
    </div>
  )
}
