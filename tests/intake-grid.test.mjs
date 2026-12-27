import assert from 'node:assert/strict'
import { test } from 'node:test'
import { read, utils, write } from '@e965/xlsx'
import { runnerImport } from 'vite'

const { module: { intakeTemplate, previewGrid, runInputMultipart } } =
  await runnerImport('./src/envelope/intake/run-input.ts')
const { module: { manualEarningsRows, worksheetRows } } =
  await runnerImport('./src/envelope/workspace/run-input.ts')

const original = [
  ['m', '2026-11-02', 365],
  ['t', '2026-11-03', 405],
  ['w', '2026-11-04', 180],
  ['th', '2026-11-05', 320],
  ['f', '2026-11-06', 80],
].map(([sourceId, day, minutes]) => ({
  sourceId, day, minutes, workweek: '2026-11-02', code: 'regular',
  personId: 'synthetic-envelope-810', evidence: 'synthetic-envelope-804',
}))
const list = (rows) => rows.map((r) => [r.sourceId, r.sourceRow, r.minutes]).sort()

function sheet(format, table) {
  const book = utils.book_new()
  utils.book_append_sheet(book, utils.aoa_to_sheet(table), 'Earnings')
  return new Uint8Array(write(book, { type: 'array', bookType: format === 'xls' ? 'biff8' : format }))
}

test('a corrected week keeps original row numbers and replays without adding entries', async () => {
  for (const format of ['csv', 'xls', 'xlsx']) {
    const template = read(intakeTemplate(format), { type: 'array' })
    const [headers] = utils.sheet_to_json(template.Sheets[template.SheetNames[0]], { header: 1 })
    const preview = async (patches, saved = []) => {
      const bytes = sheet(format, [
        headers.map(h => h === 'minutes' ? 'Duration' : h),
        ...patches.map(row => row ? headers.map(h => row[h] ?? '') : []),
      ])
      const form = new FormData()
      form.set('map.minutes', 'Duration')
      form.set('file', new File([bytes], 'week.' + format))
      const input = await runInputMultipart(new Request('http://127.0.0.1/preview', { method: 'POST', body: form }))
      return previewGrid(input, saved)
    }

    const initial = await preview([...original.slice(0, 4), ...Array(497).fill(null), original[4]])
    const saved = JSON.parse(JSON.stringify(initial.rows))
    const correction = [
      { sourceId: 'w', minutes: '' },
      { sourceId: 'm', minutes: 370 },
      { sourceId: 'th', minutes: 0 },
      { sourceId: 't', minutes: 415 },
    ]
    await assert.rejects(preview([
      correction[0], { sourceId: 'm', minutes: '37O' }, correction[2], correction[3], correction[3],
    ], saved), error => {
      assert.deepEqual(error.issues.map(i => [i.sourceId, i.location]), [
        ['m', 'Sheet row 3 · F3 · minutes'], ['t', 'Sheet row 6 · A6'],
      ])
      assert.match(error.issues[1].message, /A5/)
      return true
    })
    const corrected = await preview(correction, saved)
    assert.deepEqual(list(saved), [
      ['f', 503, 80], ['m', 2, 365], ['t', 3, 405], ['th', 5, 320], ['w', 4, 180],
    ])
    assert.deepEqual(list(corrected.rows), [
      ['f', 503, 80], ['m', 2, 370], ['t', 3, 415], ['th', 5, 0], ['w', 4, 180],
    ])
    assert.deepEqual(corrected.cells.filter(c => c.field === 'minutes').map(c =>
      [c.address, c.before, c.after, c.status, c.blank]), [
      ['F2', 180, 180, 'unchanged', true], ['F3', 365, 370, 'change', false],
      ['F4', 320, 0, 'change', false], ['F5', 405, 415, 'change', false],
    ])
    const replay = await preview(correction.toReversed(), JSON.parse(JSON.stringify(corrected.rows)))
    assert.deepEqual(replay.rows, corrected.rows)
    assert.ok(replay.cells.every(c => c.status === 'unchanged'))
  }

  // Older drafts have no worksheet positions or optional job column.
  const legacy = original.toReversed().map(row => ({
    ...row, amountCents: 0, settlement: '', state: '', riskClass: '',
  }))
  const serialized = JSON.stringify(legacy)
  const reopened = await previewGrid({ 'row0.sourceId': 't', 'row0.minutes': '' }, legacy)
  assert.equal(JSON.stringify(reopened.rows), serialized)
  const single = await previewGrid({ 'row0.sourceId': 't', 'row0.minutes': '0' }, legacy)
  assert.deepEqual(single.cells.filter(c => c.status === 'change').map(c =>
    [c.sourceId, c.field, c.before, c.after]), [['t', 'minutes', 405, 0]])
  assert.equal(JSON.stringify(legacy), serialized)
})

test('a time value must be numeric minutes, including when it is zero', async () => {
  const [row] = original
  const manual = { 'row0.rowId': 'm', 'row0.minutes': '365' }
  assert.equal(manualEarningsRows(manual).length, 1)
  for (const field of ['minutes', 'coveredMinutes']) {
    assert.throws(() => manualEarningsRows({ ...manual, ['row2.' + field]: '0' }),
      { code: 'manual_row_3_needs_an_id' })
  }
  const saved = await previewGrid({ rows: [row] }, [])
  await assert.rejects(
    previewGrid({ 'row0.sourceId': 'm', 'row2.minutes': '0' }, saved.rows),
    error => error.issues[0].location === 'Manual row 3'
  )
  for (const minutes of ['', false, '08:15']) {
    await assert.rejects(previewGrid({ rows: [{ ...row, minutes }] }, []),
      error => error.issues[0].sourceId === 'm')
  }
  for (const minutes of [0, 15.625]) {
    const result = await previewGrid({ rows: [{ ...row, minutes }] }, [])
    assert.equal(result.rows[0].minutes, minutes)
  }
  const headers = new TextDecoder().decode(intakeTemplate('csv')).trim().split(',')
  for (const cell of [false, { t: 'n', v: 0.25, z: 'h:mm' }, { t: 'e', v: 7 }]) {
    const bytes = sheet('xlsx', [headers, headers.map(h => h === 'minutes' ? cell : row[h] ?? '')])
    await assert.rejects(previewGrid({ fileBytes: bytes, format: 'xlsx' }, []),
      error => error.issues[0].location.includes('F2'))
    const other = sheet('xlsx', [['rowId', 'personId', 'coveredMinutes'], ['m', row.personId, cell]])
    assert.throws(() => worksheetRows(other), { code: 'invalid_work_minutes' })
  }
})
