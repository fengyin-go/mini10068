import { MODULE_BY_KEY } from '../data/modules.ts'
import {
  allRows,
  findReceipt,
  listRows,
  receipts,
  resetAll,
  resetRows,
  saveBooks,
  saveReceipt,
} from '../data/local-store.ts'
import type { ActionReceipt, ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '../data/types.ts'
import { domainFor } from '../domain/index.ts'
import type { ActionContext, Effect, Books } from '../domain/shared.ts'
import { applyFlags, nextId, receiptNo, revisionOf, stamp } from '../domain/shared.ts'

/**
 * 本地数据服务：统一处理校验、状态机、幂等、版本冲突与跨模块落账。
 *
 * 领域模块只返回「本行的新版本」和「要改写的其它模块」，这里负责把整份台账
 * 一次性落盘，并给每次动作留一张可回查的回执。
 */

export type ActionOptions = {
  actor?: string
  requestKey?: string
  /** 传入时与行上的修订号比对，不一致就按冲突拒绝，不覆盖别处已经改写的内容。 */
  expectedRevision?: number
  now?: string
}

function clock(options: ActionOptions): string {
  return options.now ?? new Date().toISOString()
}

function requestKeyOf(options: ActionOptions, key: string, id: number, action: string): string {
  return options.requestKey?.trim() || `${key}:${id}:${action}:${clock(options)}`
}

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

function flagged(key: string, row: EntryRow): EntryRow {
  const domain = domainFor(key)
  return applyFlags(row, domain.TERMINAL_STATUSES, domain.ABNORMAL_STATUSES)
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters).map((row) => flagged(key, row))
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

/** 模块指标来自领域层的派生计算，随跨模块数据变化而变化。 */
export function moduleMetrics(key: string): { label: string; value: number }[] {
  const domain = domainFor(key)
  const derived = domain.derive(listRows(key), allRows(), new Date().toISOString())
  return Object.entries(derived).map(([label, value]) => ({ label, value }))
}

export function createEntry(
  key: string,
  values: Record<string, string>,
  options: ActionOptions = {},
): ActionResult {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const books = allRows()
  const problems = domain.validate(values, books)
  if (problems.length) {
    return { ok: false, message: problems.join('；') }
  }
  const rows = listRows(key)
  const id = nextId(rows)
  const now = clock(options)
  const requestKey = requestKeyOf(options, key, id, '登记')
  const replay = findReceipt(requestKey)
  if (replay) {
    return { ok: true, message: '重复请求，已返回原回执', receipt: replay, replayed: true }
  }
  const ctx: ActionContext = { books, now, actor: options.actor ?? '值班员', requestKey }
  const receipt = receiptNo(ctx, key, id, '登记')
  const entry = flagged(
    key,
    stamp(
      {
        id,
        ...Object.fromEntries(meta.fields.map((field) => [field, String(values[field] ?? '').trim()])),
        status: meta.statuses[0],
        pending: true,
        abnormal: false,
        修订号: 0,
        更新时间: '',
        最近回执: '',
      },
      ctx,
      receipt,
    ),
  )
  saveBooks({ ...books, [key]: [...rows, entry] })
  const saved: ActionReceipt = {
    receiptNo: receipt,
    module: key,
    rowId: id,
    action: '登记',
    requestKey,
    actor: ctx.actor,
    at: now,
    status: entry.status,
    detail: `${meta.entity} ${String(values[meta.fields[0]] ?? '').trim()} 已登记为「${entry.status}」`,
    effects: [],
  }
  saveReceipt(saved)
  return { ok: true, message: `${meta.entity}已登记`, receipt: saved }
}

export function updateEntry(
  key: string,
  id: number,
  patch: Record<string, string>,
  options: ActionOptions = {},
): ActionResult {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const rows = listRows(key)
  const current = rows.find((row) => Number(row.id) === Number(id))
  if (!current) return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  if (options.expectedRevision !== undefined && revisionOf(current) !== options.expectedRevision) {
    return {
      ok: false,
      conflict: true,
      message: `这条${meta.entity}已被别处改写到修订号 ${revisionOf(current)}，请重新读取后再提交`,
    }
  }
  const merged: Record<string, string> = Object.fromEntries(
    meta.fields.map((field) => [field, String(patch[field] ?? current[field] ?? '').trim()]),
  )
  const problems = domain.validate(merged, allRows(), Number(id))
  if (problems.length) return { ok: false, message: problems.join('；') }
  const now = clock(options)
  const requestKey = requestKeyOf(options, key, id, '修订')
  const replay = findReceipt(requestKey)
  if (replay) return { ok: true, message: '重复请求，已返回原回执', receipt: replay, replayed: true }
  const ctx: ActionContext = { books: allRows(), now, actor: options.actor ?? '值班员', requestKey }
  const receipt = receiptNo(ctx, key, id, '修订')
  const next = flagged(key, stamp({ ...current, ...merged }, ctx, receipt))
  saveBooks({ ...allRows(), [key]: rows.map((row) => (Number(row.id) === Number(id) ? next : row)) })
  const saved: ActionReceipt = {
    receiptNo: receipt,
    module: key,
    rowId: Number(id),
    action: '修订',
    requestKey,
    actor: ctx.actor,
    at: now,
    status: next.status,
    detail: `${meta.entity} ${String(next[meta.fields[0]] ?? '')} 已修订到修订号 ${revisionOf(next)}`,
    effects: [],
  }
  saveReceipt(saved)
  return { ok: true, message: `${meta.entity}已修订`, receipt: saved }
}

export function runAction(key: string, id: number, action: string, options: ActionOptions = {}): ActionResult {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const rows = listRows(key)
  const current = rows.find((row) => Number(row.id) === Number(id))
  if (!current) return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  if (!domain.actionTarget(action)) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const now = clock(options)
  const requestKey = requestKeyOf(options, key, id, action)
  const replay = findReceipt(requestKey)
  if (replay) {
    return { ok: true, message: '重复请求，已返回原回执', receipt: replay, replayed: true }
  }
  if (options.expectedRevision !== undefined && revisionOf(current) !== options.expectedRevision) {
    return {
      ok: false,
      conflict: true,
      message: `这条${meta.entity}已被别处改写到修订号 ${revisionOf(current)}，请重新读取后再提交`,
    }
  }
  const books = allRows()
  const ctx: ActionContext = { books, now, actor: options.actor ?? '值班员', requestKey }
  const outcome = domain.applyAction(current, action, ctx)
  if (!outcome.ok || !outcome.row) {
    return { ok: false, message: outcome.message }
  }
  const next: Books = { ...books, [key]: rows.map((row) => (Number(row.id) === Number(id) ? outcome.row! : row)) }
  const notes: string[] = []
  for (const effect of (outcome.effects ?? []) as Effect[]) {
    next[effect.module] = effect.apply(next[effect.module] ?? [])
    notes.push(`${effect.module}:${effect.note}`)
  }
  saveBooks(next)
  const saved: ActionReceipt = {
    receiptNo: receiptNo(ctx, key, Number(id), action),
    module: key,
    rowId: Number(id),
    action,
    requestKey,
    actor: ctx.actor,
    at: now,
    status: outcome.row.status,
    detail: outcome.detail ?? outcome.message,
    effects: notes,
  }
  saveReceipt(saved)
  return { ok: true, message: outcome.message, receipt: saved }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

export function resetEverything(): OverviewResult {
  resetAll()
  return loadOverview()
}

export function actionReceipts(): ActionReceipt[] {
  return [...receipts()].reverse()
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status', '修订号', '更新时间', '最近回执']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters).map((item) => flagged(key, item))) {
    lines.push(
      [
        row.id,
        ...meta.fields.map((field) => row[field] ?? ''),
        row.status,
        row.修订号 ?? 0,
        row.更新时间 ?? '',
        row.最近回执 ?? '',
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = (rows[meta.key] ?? []).map((row) => flagged(meta.key, row))
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
