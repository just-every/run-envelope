import { providerInput } from './provider-input'
import { read, SSF, utils, write, type CellObject } from '@e965/xlsx'
import type { Actor } from '../access'
import type { Input } from '../records'
import { date, text, PayrollError } from '../security'
import {
  WorkspaceStore,
  digest,
  objectId,
  revision,
  choice,
} from '../workspace/store'

export const intakeColumns = [
  'sourceId',
  'personId',
  'day',
  'workweek',
  'code',
  'minutes',
  'amountCents',
  'settlement',
  'evidence',
  'state',
  'riskClass',
  'job',
] as const
export const intakeCodes = [
  'regular',
  'bonus',
  'nondiscretionary-bonus',
  'commission',
  'other-earning',
  'reimbursement',
  'tip',
  'service-charge',
  'paid-leave',
  'unpaid-leave',
  'meal-premium',
  'rest-premium',
  'wa-assessment-hours',
  'or-assessment-hours',
] as const
export interface IntakeLine {
  sourceId: string
  /** Physical worksheet row on first import. Manual and older rows may have none. */
  sourceRow?: number
  personId: string
  day: string
  workweek: string
  code: string
  minutes: number
  amountCents: number
  settlement: string
  evidence: string
  state: string
  riskClass: string
  job: string
}
export interface RunInput {
  namespace: string
  rows: IntakeLine[]
  fileDigest: string
  editorId: string
  editorName: string
  format: string
  providerCapture?: Input
}
type Cell = {
  sourceId: string
  sourceRow?: number
  address?: string
  blank?: boolean
  personId: string
  workweek: string
  code: string
  field: string
  before: string | number | null
  after: string | number
  status: 'create' | 'change' | 'unchanged'
}
type GridIssue = { code: string; location: string; sourceId?: string; message: string }
export class IntakeGridError extends PayrollError {
  constructor(readonly issues: GridIssue[]) {
    super(issues[0].code)
  }
}
const amount = (v: unknown, fractional = false) => {
  if (
    typeof v !== 'number' &&
    (typeof v !== 'string' || !/^\d+(?:\.\d{1,6})?$/.test(v))
  )
    throw new PayrollError('invalid_intake_number')
  const n = Number(v)
  if (
    !Number.isFinite(n) ||
    n < 0 ||
    n > 100000000 ||
    (!fractional && !Number.isSafeInteger(n))
  )
    throw new PayrollError('invalid_intake_number')
  return n
}
const empty = (v: unknown) => v === undefined || v === null || v === ''
const fileHash = async (bytes: Uint8Array) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)),
    byte => byte.toString(16).padStart(2, '0')
  ).join('')

/** One bounded workbook, no formulas, inferred people, hidden worksheets or executable macros. */
export function workbookRows(bytes: Uint8Array, mapping: Input = {}) {
  let book
  try {
    book = read(bytes, {
      type: 'array',
      raw: true,
      cellFormula: true,
      bookVBA: true,
      cellNF: true,
    })
  } catch {
    throw new PayrollError('invalid_intake_file')
  }
  if (
    book.SheetNames.length !== 1 ||
    book.vbaraw ||
    book.Workbook?.Sheets?.some((s) => s.Hidden)
  )
    throw new PayrollError('single_plain_worksheet_required')
  const sheet = book.Sheets[book.SheetNames[0]]
  // A read limit can silently drop the tail of a sparse sheet. Count populated
  // rows and keep their addresses without expanding the empty space between them.
  const table = new Map<number, Map<number, CellObject>>()
  for (const [key, cell] of Object.entries(sheet)) {
    if (key.startsWith('!')) continue
    if (cell.f || cell.l || (typeof cell.v === 'string' && /^\s*[=+@]/.test(cell.v)))
      throw new PayrollError('intake_formula_or_link_refused')
    if (cell.t === 'e')
      throw new IntakeGridError([{
        code: 'intake_formula_or_link_refused', location: key,
        message: 'Replace the worksheet error with a plain value.'
      }])
    if (empty(cell.v)) continue
    const { r, c } = utils.decode_cell(key)
    if (!table.has(r)) table.set(r, new Map())
    table.get(r)!.set(c, cell)
    if (table.size > 501) throw new PayrollError('intake_row_limit')
  }
  if (table.size < 2) throw new PayrollError('intake_row_limit')
  const [[headerRow, header], ...rows] = [...table].sort(([a], [b]) => a - b)
  const headers = new Map<string, number>()
  for (const [column, cell] of header) {
    const name = String(cell.v)
    if (headers.has(name)) throw new PayrollError('duplicate_intake_column')
    headers.set(name, column)
  }
  const selected = intakeColumns.map((key) => String(mapping[key] || key))
  const mappingIssues: GridIssue[] = []
  for (const [i, name] of selected.entries()) {
    const field = intakeColumns[i]
    if (selected.indexOf(name) !== i || (field !== 'job' && !headers.has(name)))
      mappingIssues.push({
        code: 'intake_column_mapping_required',
        location: `Header row ${headerRow + 1} · ${field}`,
        message: headers.has(name)
          ? `“${name}” is already mapped. Choose a separate column for each field.`
          : `“${name}” was not found. Enter the exact heading under Map spreadsheet columns.`,
      })
  }
  if (mappingIssues.length) throw new IntakeGridError(mappingIssues)
  const columns = selected.map((h) => headers.get(h) ?? -1)
  const minutes = columns[intakeColumns.indexOf('minutes')]
  return rows.map(([r, row]) => {
    const time = row.get(minutes)
    return {
      ...Object.fromEntries(intakeColumns.map((key, i) => [key, row.get(columns[i])?.v ?? ''])),
      sourceRow: r + 1,
      sourceAddress: utils.encode_cell({ r, c: columns[0] }),
      minutesAddress: utils.encode_cell({ r, c: minutes }),
      // Clock-formatted numbers store fractions of a day.
      timeFormatted: time?.t === 'n' && !!time.z && SSF.is_date(time.z),
    }
  })
}
export function intakeTemplate(format: string) {
  choice(format, ['csv', 'xls', 'xlsx'])
  const book = utils.book_new()
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([[...intakeColumns]]),
    'Earnings'
  )
  return new Uint8Array(
    write(book, {
      type: 'array',
      bookType: format === 'xls' ? 'biff8' : (format as 'csv' | 'xlsx'),
    })
  )
}
export async function runInputMultipart(request: Request): Promise<Input> {
  const reader = request.body?.getReader()
  if (!reader) throw new PayrollError('invalid_input')
  let size = 0
  const chunks: Uint8Array[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > 700000) {
      await reader.cancel()
      throw new PayrollError('input_too_large', 413)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  let form: FormData
  try {
    form = await new Response(bytes, {
      headers: { 'content-type': request.headers.get('content-type')! },
    }).formData()
  } catch {
    throw new PayrollError('invalid_input')
  }
  const values: Input = {}
  for (const [key, value] of form) {
    if (Object.hasOwn(values, key)) throw new PayrollError('duplicate_input')
    values[key] = value
  }
  const file = values.file
  if (file instanceof File && file.size) {
    if (file.size > 512000 || !/\.(csv|xls|xlsx)$/i.test(file.name))
      throw new PayrollError('invalid_intake_file')
    const content = new Uint8Array(await file.arrayBuffer())
    values.fileBytes = content
    values.format = file.name.split('.').at(-1)!.toLowerCase()
  }
  return values
}
async function intakePatches(input: Input, providerRows?: IntakeLine[]) {
  let patches: unknown = providerRows ?? input.rows,
    format = choice(input.format || 'grid', ['grid', 'csv', 'xls', 'xlsx']),
    fileDigest = ''
  let mapping: Input = {}
  try {
    mapping =
      typeof input.columnMap === 'string'
        ? JSON.parse(input.columnMap || '{}')
        : ((input.columnMap as Input) ?? {})
  } catch {
    throw new PayrollError('invalid_column_mapping')
  }
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping))
    throw new PayrollError('invalid_column_mapping')
  for (const key of intakeColumns)
    if (typeof input['map.' + key] === 'string' && input['map.' + key])
      mapping[key] = input['map.' + key]
  if (providerRows && (input.fileBytes || input.csv || input.rows))
    throw new PayrollError('provider_capture_conflict')
  const manual = [0, 1, 2]
    .map((i): Input => ({
      ...Object.fromEntries(intakeColumns.map((key) => [key, input[`row${i}.${key}`] ?? ''])),
      manualRow: i + 1,
    }))
    // An untouched older form posts "regular" for all three rows.
    .filter((row) => intakeColumns.some(
      (key) => !empty(row[key]) && !(key === 'code' && row[key] === 'regular')
    ))
  const pasted = typeof input.csv === 'string' && input.csv.trim()
  if ([input.fileBytes, pasted, patches, manual.length].filter(Boolean).length > 1)
    throw new IntakeGridError([{
      code: 'intake_input_conflict', location: 'Input',
      message: 'Preview one file, pasted CSV or set of manual rows at a time.'
    }])
  if (input.fileBytes instanceof Uint8Array) {
    patches = workbookRows(input.fileBytes, mapping)
    fileDigest = await fileHash(input.fileBytes)
  } else if (typeof input.csv === 'string' && input.csv.trim()) {
    const bytes = new TextEncoder().encode(input.csv)
    patches = workbookRows(bytes, mapping)
    fileDigest = await fileHash(bytes)
    format = 'csv'
  } else if (typeof patches === 'string') {
    try {
      patches = JSON.parse(patches)
    } catch {
      throw new PayrollError('invalid_intake_rows')
    }
  }
  patches ??= manual
  if (!Array.isArray(patches) || !patches.length || patches.length > 500)
    throw new PayrollError('intake_row_limit')

  return { patches, manual: patches === manual, format, fileDigest }
}

/** Assemble a tentative grid without writing a version or changing saved rows. */
export async function previewGrid(input: Input, previous: IntakeLine[], providerRows?: IntakeLine[]) {
  const { patches, manual, format, fileDigest } = await intakePatches(input, providerRows)
  const saved = new Map(previous.map((row) => [row.sourceId, row]))
  const rows = new Map(saved)
  const seen = new Map<string, string>()
  const issues: GridIssue[] = []
  const cells: Cell[] = []
  const updates: IntakeLine[] = []
  for (const [index, raw] of patches.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new PayrollError('invalid_intake_row')
    const patch = raw as Input
    const position = fileDigest ? `Sheet row ${patch.sourceRow}`
      : manual ? `Manual row ${patch.manualRow}` : `Row ${index + 1}`
    const idLocation = fileDigest ? `${position} · ${patch.sourceAddress}` : position
    if (!providerRows && (typeof patch.sourceId !== 'string' || !patch.sourceId.trim())) {
      issues.push({ code: 'invalid_intake_row', location: idLocation,
        message: 'Enter a stable source row ID. Clear the entire row if it is unused.' })
      continue
    }
    const sourceId = text(patch.sourceId, 120)
    const first = seen.get(sourceId)
    const prior = saved.get(sourceId)
    const merged = Object.fromEntries(
      intakeColumns.map((key) => [
        key,
        empty(patch[key]) ? (prior?.[key] ?? '') : patch[key],
      ])
    ) as Input
    if (manual && empty(merged.code)) merged.code = 'regular'
    if (first) {
      issues.push({ code: 'duplicate_intake_source', location: idLocation, sourceId,
        message: `Also listed at ${first}. Check both lines and keep only one entry for this ID.` })
    } else seen.set(sourceId, idLocation)

    const location = fileDigest ? `${position} · ${patch.minutesAddress} · minutes` : position + ' · minutes'
    let minutes: number
    if (!providerRows && empty(merged.minutes) &&
      ['regular', 'wa-assessment-hours', 'or-assessment-hours'].includes(String(merged.code))) {
      issues.push({ code: 'invalid_intake_minutes', location, sourceId,
        message: 'A new time entry needs minutes. Enter 0 only for a real zero.' })
      continue
    }
    try {
      if (fileDigest && patch.timeFormatted) throw new PayrollError('invalid_intake_number')
      minutes = amount(empty(merged.minutes) ? 0 : merged.minutes, true)
      if (minutes > 1440) throw new PayrollError('invalid_intake_minutes')
    } catch (error) {
      if (providerRows || !(error instanceof PayrollError)) throw error
      const value = fileDigest && patch.timeFormatted ? 'A clock or date' : `“${String(patch.minutes).slice(0, 80)}”`
      issues.push({ code: error.code, location, sourceId,
        message: `${value} is not a valid duration. Enter 0 to 1440 in numeric minutes, such as 90 or 90.5.${prior ? ` A blank keeps ${prior.minutes} minutes.` : ''}` })
      continue
    }
    if (first) continue

    // The exact apply form sends the preview rows back in source-ID order.
    // Keep the first worksheet position even if a later file changes order.
    const importedRow =
      (fileDigest || format !== 'grid') &&
      typeof patch.sourceRow === 'number' && Number.isSafeInteger(patch.sourceRow) &&
      patch.sourceRow > 0 ? patch.sourceRow : undefined
    const sourceRow = prior ? prior.sourceRow : importedRow
    const line: IntakeLine = {
      sourceId,
      ...(sourceRow ? { sourceRow } : {}),
      personId: objectId(merged.personId),
      day: date(merged.day),
      workweek: date(merged.workweek),
      code: choice(merged.code, intakeCodes),
      minutes,
      amountCents: amount(merged.amountCents || 0),
      settlement: empty(merged.settlement)
        ? ''
        : choice(merged.settlement, ['cash', 'paycheck']),
      evidence: text(merged.evidence, 500),
      state: empty(merged.state) ? '' : text(merged.state, 2),
      riskClass: empty(merged.riskClass) ? '' : text(merged.riskClass, 80),
      job: empty(merged.job) ? '' : text(merged.job, 120),
    }
    updates.push(line)
    let changed = false
    for (const field of intakeColumns) {
      // Older versions can lack the optional job column.
      const before = prior ? prior[field] ?? '' : null
      const status = !prior ? 'create' : before === line[field] ? 'unchanged' : 'change'
      if (status !== 'unchanged') changed = true
      cells.push({
        sourceId, personId: line.personId, workweek: line.workweek, code: line.code,
        field, before, after: line[field], status,
        ...(fileDigest ? { sourceRow: Number(patch.sourceRow) } : {}),
        ...(!providerRows && field === 'minutes' ? { blank: empty(patch.minutes),
          ...(fileDigest ? { address: String(patch.minutesAddress) } : {}) } : {}),
      })
    }
    if (changed) rows.set(sourceId, line)
  }
  if (issues.length) throw new IntakeGridError(issues)
  if (rows.size > 500) throw new PayrollError('intake_row_limit')
  return {
    // A no-op must also preserve the serialization of older unsorted records.
    rows: cells.every((cell) => cell.status === 'unchanged')
      ? previous.slice()
      : [...rows.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
    cells, seen, updates, format, fileDigest,
  }
}

export class RunIntake {
  constructor(public store: WorkspaceStore) {}
  async rows(actor: Actor) {
    return this.store.list<RunInput>(actor, 'run-intake', undefined, true)
  }
  async preview(actor: Actor, input: Input) {
    await this.store.authority(actor, 'rates:propose', undefined, true)
    const id = objectId(input.id), expected = revision(input.version)
    const existing = (await this.store.list<RunInput>(actor, 'run-intake', undefined, true, true, id))[0]
    const provider = input.providerCapture ? await providerInput(input.providerCapture, existing?.data.providerCapture) : undefined
    const namespace = provider?.namespace ?? text(input.namespace, 120)
    if ((existing?.version ?? 0) !== expected)
      throw new PayrollError('intake_version_conflict', 409)
    if (existing && existing.data.namespace !== namespace)
      throw new PayrollError('intake_namespace_immutable', 409)
    if (existing?.data.providerCapture && !provider)
      throw new PayrollError('provider_capture_required', 409)
    const draft = await previewGrid(input, existing?.data.rows ?? [], provider?.rows)
    const { rows, cells, seen, format } = draft
    let { fileDigest } = draft
    const people = new Map(
      (await this.store.records.people(actor)).map((p) => [p.id, p])
    )
    for (const line of draft.updates) {
      if (!people.has(line.personId))
        throw new PayrollError('intake_person_mapping_required', 409)
      await this.store.authority(actor, 'rates:propose', line.personId, true)
      const weekEnd = new Date(line.workweek + 'T12:00:00Z')
      weekEnd.setUTCDate(weekEnd.getUTCDate() + 6)
      if (
        line.day < line.workweek ||
        line.day > weekEnd.toISOString().slice(0, 10)
      )
        throw new PayrollError('intake_workweek_mismatch')
      if (line.code === 'tip' && !line.settlement)
        throw new PayrollError('tip_settlement_required', 409)
      if (line.code === 'service-charge' && line.settlement !== 'paycheck')
        throw new PayrollError('service_charge_unpaid_wage_evidence_required', 409)
      if (!['tip', 'service-charge'].includes(line.code) && line.settlement)
        throw new PayrollError('unexpected_tip_settlement')
      if (line.code === 'regular' && line.amountCents !== 0)
        throw new PayrollError('regular_hours_require_reviewed_rate')
      if (
        line.code !== 'regular' &&
        !['meal-premium','rest-premium','paid-leave','unpaid-leave'].includes(line.code) &&
        !line.code.endsWith('assessment-hours') &&
        line.minutes !== 0
      )
        throw new PayrollError('premium_or_earning_cannot_create_hours')
      if (line.code === 'unpaid-leave' && line.amountCents !== 0)
        throw new PayrollError('unpaid_leave_cannot_create_pay')
      if (['meal-premium','rest-premium'].includes(line.code) && line.minutes &&
        (line.minutes !== 60 || line.amountCents !== 0 || line.state !== 'CA'))
        throw new PayrollError('california_premium_unit_required', 409)
      if (
        line.code.endsWith('assessment-hours') &&
        (line.amountCents ||
          line.state !== (line.code.startsWith('wa-') ? 'WA' : 'OR') ||
          (line.state === 'WA' && !line.riskClass))
      )
        throw new PayrollError('invalid_assessment_allocation')
    }
    if (provider)
      for (const row of rows) if (!seen.has(row.sourceId) && (row.minutes || row.amountCents))
        throw new PayrollError('provider_removed_row_requires_explicit_zero', 409)
    const incidents = rows.filter(r => ['meal-premium','rest-premium'].includes(r.code) && r.minutes)
    if (new Set(incidents.map(r => JSON.stringify([r.personId,r.day,r.code]))).size !== incidents.length)
      throw new PayrollError('duplicate_daily_premium', 409)
    for (const personId of new Set(rows.map((r) => r.personId))) {
      const weeks = [
        ...new Set(
          rows.filter((r) => r.personId === personId).map((r) => r.workweek)
        ),
      ].sort()
      if (
        weeks.some(
          (w) => (Date.parse(w) - Date.parse(weeks[0])) % 604800000 !== 0
        )
      )
        throw new PayrollError('intake_workweek_conflict')
    }
    const claims = await Promise.all(
      [...new Set([...rows.map(r => r.sourceId), ...(provider?.sourceClaims ?? [])])]
        .map(sourceId => digest(JSON.stringify([namespace, sourceId])))
    )
    if (await this.store.records.statement(
      'SELECT 1 FROM env_privacy_source_fences WHERE company_id=? AND source_hash IN(SELECT value FROM json_each(?))',
      [actor.company, JSON.stringify(claims)]
    ).first()) throw new PayrollError('erased_source', 409)
    const collision = await this.store.records
      .statement(
        `SELECT source_person_id FROM env_workspace_review_inputs WHERE company_id=? AND source_kind='intake-source' AND object_id!=? AND source_person_id IN(SELECT value FROM json_each(?))`,
        [actor.company, id, JSON.stringify(claims)]
      )
      .first()
    if (collision) throw new PayrollError('source_already_assigned_to_run', 409)
    if (
      !fileDigest &&
      typeof input.fileDigest === 'string' &&
      /^[a-f0-9]{64}$/.test(input.fileDigest)
    )
      fileDigest = input.fileDigest
    const data: RunInput = {
      namespace,
      rows,
      fileDigest,
      editorId: actor.session.operator.id,
      editorName: actor.session.operator.displayName,
      format,
      ...(provider ? { providerCapture: provider.capture } : {}),
    }
    const exact = await digest(
      JSON.stringify([
        actor.company,
        actor.session.id,
        actor.grant.version,
        id,
        expected,
        namespace,
        rows,
        fileDigest,
        format,
        provider?.capture ?? null,
      ])
    )
    return {
      id,
      version: expected,
      data,
      cells,
      digest: exact,
      claims,
      unchanged: Boolean(
        existing && JSON.stringify(existing.data.rows) === JSON.stringify(rows) && JSON.stringify(existing.data.providerCapture) === JSON.stringify(data.providerCapture)
      ),
      existing,
    }
  }
  async apply(actor: Actor, input: Input) {
    const preview = await this.preview(actor, input)
    if (input.digest !== preview.digest)
      throw new PayrollError('intake_preview_changed', 409)
    if (preview.unchanged)
      return { id: preview.id, version: preview.version, replayed: true }
    const people = [...new Set(preview.data.rows.map((r) => r.personId))]
    const pins = await Promise.all(
      people.map(async (id) => ({
        id,
        version: (await this.store.records.person(actor, id)).version,
      }))
    )
    return {
      ...(await this.store.append(
        actor,
        'run-intake',
        preview.id,
        preview.version,
        preview.data,
        undefined,
        true,
        { people: pins, exclusiveSourceIds: preview.claims }
      )),
      replayed: false,
    }
  }
}
