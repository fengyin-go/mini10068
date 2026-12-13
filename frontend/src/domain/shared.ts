import type { EntryRow } from '../data/types.ts'

/**
 * 领域层共享的账本快照、动作上下文与取值工具。
 *
 * 每个领域模块只读传入的账本、只返回本行的新版本和要落到别的模块的整表效果，
 * 不直接写存储；落盘、幂等和版本冲突由 `api/local-service.ts` 统一处理。
 */

/** 一次动作看到的全量业务账本：模块 key -> 记录数组。 */
export type Books = Record<string, EntryRow[]>

/** 动作对另一个模块的整表改写：在主行落账之后按当前表执行，可作用于本模块。 */
export type Effect = {
  module: string
  apply: (rows: EntryRow[]) => EntryRow[]
  note: string
}

export type ActionContext = {
  books: Books
  /** 当前业务时点，ISO 字符串。 */
  now: string
  actor: string
  requestKey: string
}

export type ActionOutcome = {
  ok: boolean
  message: string
  row?: EntryRow
  effects?: Effect[]
  detail?: string
}

/** 不在表格里展示、但参与幂等与冲突判断的系统字段。 */
export const SYSTEM_FIELDS = ['修订号', '更新时间', '最近回执'] as const

export function rowsOf(books: Books, module: string): EntryRow[] {
  return books[module] ?? []
}

export function text(row: EntryRow, field: string): string {
  const value = row[field]
  return value === undefined || value === null ? '' : String(value).trim()
}

export function numeric(row: EntryRow, field: string): number {
  const raw = text(row, field).replace(/,/g, '')
  if (!raw) return Number.NaN
  return Number(raw)
}

export function isBlank(value: unknown): boolean {
  return value === undefined || value === null || String(value).trim() === ''
}

export function findBy(rows: EntryRow[], field: string, value: string): EntryRow | undefined {
  const wanted = String(value ?? '').trim()
  return rows.find((row) => text(row, field) === wanted)
}

export function nextId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

export function businessKey(row: EntryRow, field: string): string {
  return text(row, field).toUpperCase()
}

export function countBy(rows: EntryRow[], field: string, value: string): number {
  return rows.filter((row) => text(row, field) === value).length
}

export function countStatus(rows: EntryRow[], status: string): number {
  return rows.filter((row) => row.status === status).length
}

/** 解析「标准范围」：支持 60-90、60~90、≥60、≤90 四种写法。 */
export type NumericRange = { min: number; max: number }

export function parseRange(raw: string): NumericRange | null {
  const value = String(raw ?? '').trim().replace(/，/g, ',')
  if (!value) return null
  const between = value.match(/^(-?\d+(?:\.\d+)?)\s*[-~至到]\s*(-?\d+(?:\.\d+)?)$/)
  if (between) {
    const min = Number(between[1])
    const max = Number(between[2])
    return min <= max ? { min, max } : null
  }
  const lower = value.match(/^(?:≥|>=|不低于|不少于)\s*(-?\d+(?:\.\d+)?)$/)
  if (lower) return { min: Number(lower[1]), max: Number.POSITIVE_INFINITY }
  const upper = value.match(/^(?:≤|<=|不高于|不超过)\s*(-?\d+(?:\.\d+)?)$/)
  if (upper) return { min: Number.NEGATIVE_INFINITY, max: Number(upper[1]) }
  return null
}

export function withinRange(value: number, range: NumericRange): boolean {
  if (Number.isNaN(value)) return false
  return value >= range.min && value <= range.max
}

/** 偏离标准范围的幅度，用标准范围宽度归一化；范围退化为单边时按绝对值算。 */
export function deviation(value: number, range: NumericRange): number {
  if (Number.isNaN(value)) return Number.POSITIVE_INFINITY
  const span = range.max - range.min
  if (!Number.isFinite(span) || span <= 0) return Math.abs(value - range.min) > 0 ? Math.abs(value - range.min) : 0
  if (value < range.min) return (range.min - value) / span
  if (value > range.max) return (value - range.max) / span
  return 0
}

export function today(ctx: ActionContext): string {
  return ctx.now.slice(0, 10)
}

function toUtcDays(value: string): number {
  const match = String(value ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return Number.NaN
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000
}

/** 从 from 到 to 的整天数；日期不可解析时返回 NaN。 */
export function daysBetween(from: string, to: string): number {
  const left = toUtcDays(from)
  const right = toUtcDays(to)
  return Number.isNaN(left) || Number.isNaN(right) ? Number.NaN : right - left
}

export function addDays(date: string, days: number): string {
  const base = toUtcDays(date)
  if (Number.isNaN(base)) return ''
  return new Date((base + days) * 86400000).toISOString().slice(0, 10)
}

export function isDate(value: string): boolean {
  return !Number.isNaN(toUtcDays(value))
}

export function receiptNo(ctx: ActionContext, module: string, rowId: number, action: string): string {
  const tail = ctx.requestKey.replace(/[^0-9a-zA-Z]/g, '').slice(-8).toUpperCase() || 'NOKEY'
  return `${module.toUpperCase()}-${rowId}-${action}-${tail}`
}

/** 按模块声明的终态与异常态重算行上的待办/异常标记。 */
export function applyFlags(row: EntryRow, terminal: string[], abnormal: string[]): EntryRow {
  return {
    ...row,
    pending: !terminal.includes(row.status),
    abnormal: abnormal.includes(row.status),
  }
}

/** 写系统字段：修订号加一、记录时点与回执号。 */
export function stamp(row: EntryRow, ctx: ActionContext, receipt: string): EntryRow {
  return {
    ...row,
    修订号: Number(row.修订号 ?? 0) + 1,
    更新时间: ctx.now,
    最近回执: receipt,
  }
}

export function revisionOf(row: EntryRow): number {
  return Number(row.修订号 ?? 0)
}

export function replaceRow(rows: EntryRow[], next: EntryRow): EntryRow[] {
  const index = rows.findIndex((row) => Number(row.id) === Number(next.id))
  if (index < 0) return [...rows, next]
  const copy = [...rows]
  copy[index] = next
  return copy
}

export function appendRow(rows: EntryRow[], next: EntryRow): EntryRow[] {
  return [...rows, next]
}

/** 按条件批量改写：没有命中任何行时原样返回，避免产生空效果。 */
export function patchWhere(
  rows: EntryRow[],
  match: (row: EntryRow) => boolean,
  patch: (row: EntryRow) => EntryRow,
): { rows: EntryRow[]; changed: number } {
  let changed = 0
  const next = rows.map((row) => {
    if (!match(row)) return row
    changed += 1
    return patch(row)
  })
  return { rows: changed ? next : rows, changed }
}

/** 给跨模块写入用的行改写：修订号加一并带上回执号与时点。 */
export function touch(row: EntryRow, ctx: ActionContext, receipt: string, patch: Partial<EntryRow> = {}): EntryRow {
  return {
    ...row,
    ...patch,
    修订号: Number(row.修订号 ?? 0) + 1,
    更新时间: ctx.now,
    最近回执: receipt,
  }
}

/** 幂等追加：业务键已存在时不再新增，返回原表。 */
export function appendOnce(
  rows: EntryRow[],
  next: EntryRow,
  field: string,
): { rows: EntryRow[]; added: boolean } {
  if (findBy(rows, field, text(next, field))) return { rows, added: false }
  return { rows: appendRow(rows, next), added: true }
}

export function blankRow(module: string, id: number, status: string, fields: Record<string, string>): EntryRow {
  return {
    id,
    status,
    pending: true,
    abnormal: false,
    修订号: 0,
    更新时间: '',
    最近回执: '',
    ...fields,
  }
}
