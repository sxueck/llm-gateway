import type { VirtualKeyQuotaUpsert } from '@/api/virtual-key'
import { buildQuotaUpserts, type QuotaUpsertResult, type VirtualKeyQuotaRow } from '@/utils/virtual-key-quota'

/** Keep persisted removals visible and undoable; new rows can simply disappear. */
export function removeEditorRow(rows: VirtualKeyQuotaRow[], index: number, baseline: Record<string, number>): void {
  const row = rows[index]
  if (Object.prototype.hasOwnProperty.call(baseline, row.model)) row.op = 'remove'
  else rows.splice(index, 1)
}

/** Validate the whole draft before filtering out unchanged persisted entries. */
export function changedQuotaUpserts(rows: VirtualKeyQuotaRow[], baseline: Record<string, number>): QuotaUpsertResult {
  const result = buildQuotaUpserts(rows)
  if (!result.ok) return result
  const upserts: VirtualKeyQuotaUpsert[] = result.upserts.filter(({ model, limitMillions }) =>
    limitMillions === null ? Object.prototype.hasOwnProperty.call(baseline, model) : baseline[model] !== limitMillions
  )
  return { ok: true, upserts }
}
