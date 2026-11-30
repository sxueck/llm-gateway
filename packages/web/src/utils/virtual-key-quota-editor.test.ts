import { describe, expect, it } from 'vitest'
import { changedQuotaUpserts, removeEditorRow } from '@/utils/virtual-key-quota-editor'
import type { VirtualKeyQuotaRow } from '@/utils/virtual-key-quota'

describe('single-key quota draft', () => {
  it('stages deletion of the last saved row and supports undo', () => {
    const rows: VirtualKeyQuotaRow[] = [{ model: 'a', op: 'set', limitMillions: 1 }]
    const baseline = { a: 1 }
    removeEditorRow(rows, 0, baseline)
    expect(changedQuotaUpserts(rows, baseline)).toEqual({ ok: true, upserts: [{ model: 'a', limitMillions: null }] })
    rows[0].op = 'set'
    expect(changedQuotaUpserts(rows, baseline)).toEqual({ ok: true, upserts: [] })
  })

  it('drops an unsaved row and submits only changes', () => {
    const rows: VirtualKeyQuotaRow[] = [
      { model: 'a', op: 'set', limitMillions: 1 },
      { model: 'b', op: 'set', limitMillions: 0.001 },
      { model: 'new', op: 'set', limitMillions: 3 }
    ]
    removeEditorRow(rows, 2, { a: 1 })
    expect(changedQuotaUpserts(rows, { a: 1 })).toEqual({ ok: true, upserts: [{ model: 'b', limitMillions: 0.001 }] })
  })

  it('validates duplicate and invalid rows before filtering unchanged entries', () => {
    expect(changedQuotaUpserts([{ model: 'a', op: 'set', limitMillions: 1 }, { model: 'a', op: 'remove', limitMillions: null }], { a: 1 })).toMatchObject({ ok: false, reason: 'duplicate-model' })
    expect(changedQuotaUpserts([{ model: 'a', op: 'set', limitMillions: 0 }], { a: 1 })).toMatchObject({ ok: false, reason: 'invalid-limit' })
  })
})
