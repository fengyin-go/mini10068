import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  findBy,
  isBlank,
  numeric,
  receiptNo,
  rowsOf,
  stamp,
  text,
} from './shared.ts'

export const MODULE = 'spares'
export const ENTITY = '备件'
export const NAME = '备件点检'
export const OPERATION_TERM = '登记偏低'
export const FIELDS = ['备件编号', '备件名称', '所在库位', '在库数量', '最低数量', '点检人', '备注']
export const REQUIRED_FIELDS = ['备件编号', '备件名称', '所在库位']
export const STATUS_ORDER = ['充足', '偏低', '缺件', '已申领']
export const ACTION_RULES: Record<string, string> = { 登记偏低: '偏低', 标记缺件: '缺件', 发起申领: '已申领' }
export const TERMINAL_STATUSES = ['已申领']
export const ABNORMAL_STATUSES = ['缺件']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 在库数量与最低数量必须是非负整数，否则偏低与缺件判定没有依据。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['备件编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('备件编号须为四位字母加四位数字，例如 SPAR-0001')
  for (const field of ['在库数量', '最低数量']) {
    if (isBlank(values[field])) {
      problems.push(`缺少必填字段：${field}`)
      continue
    }
    const amount = Number(values[field])
    if (!Number.isInteger(amount) || amount < 0) problems.push(`${field}必须是非负整数`)
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '备件编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`备件编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 缺口数量：最低数量减去在库数量，负数记 0。 */
export function shortage(row: EntryRow): number {
  const stock = numeric(row, '在库数量')
  const floor = numeric(row, '最低数量')
  if (!Number.isFinite(stock) || !Number.isFinite(floor)) return 0
  return Math.max(0, floor - stock)
}

export function canApply(row: EntryRow, action: string, _ctx: ActionContext): string {
  const stock = numeric(row, '在库数量')
  const floor = numeric(row, '最低数量')
  if (action === '登记偏低') {
    if (row.status !== '充足') return `备件当前为「${row.status}」，只有充足的备件可以登记偏低`
    if (!Number.isFinite(stock) || !Number.isFinite(floor)) return '在库数量与最低数量必须先填成数字'
    if (stock >= floor) return `在库数量 ${stock} 不低于最低数量 ${floor}，不能登记偏低`
    return ''
  }
  if (action === '标记缺件') {
    if (row.status !== '充足' && row.status !== '偏低') {
      return `备件当前为「${row.status}」，只有充足或偏低的备件可以标记缺件`
    }
    if (stock !== 0) return `在库数量为 ${stock}，只有归零才能标记缺件`
    return ''
  }
  if (action === '发起申领') {
    if (row.status !== '偏低' && row.status !== '缺件') {
      return `备件当前为「${row.status}」，只有偏低或缺件的备件可以申领`
    }
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '备件编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const patch: Record<string, string> = { status: target }
  if (action === '发起申领') {
    patch.备注 = `${text(row, '备注') ? `${text(row, '备注')}；` : ''}申领缺口 ${shortage(row)} 件`
  }
  const next = applyFlags(stamp({ ...row, ...patch }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  return {
    ok: true,
    message: `${ENTITY}已${action}，当前状态「${target}」`,
    row: next,
    effects: [],
    detail: `${ENTITY} ${code} 转为「${target}」，当前缺口 ${shortage(next)} 件`,
  }
}

/** 备件台账指标：缺口总量与缺件数量。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  const gap = rows.reduce((sum, row) => sum + shortage(row), 0)
  return {
    备件总数: rows.length,
    偏低备件: countStatus(rows, '偏低'),
    缺件备件: countStatus(rows, '缺件'),
    已申领备件: countStatus(rows, '已申领'),
    缺口总件数: gap,
  }
}

export function domainSnapshot(rows: EntryRow[], books?: Books, now = new Date().toISOString()) {
  const scope = books ?? { [MODULE]: rows }
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(STATUS_ORDER.map((status) => [status, countStatus(rows, status)])),
    derived: derive(rows, scope, now),
  }
}

export function lookup(books: Books, code: string): EntryRow | undefined {
  return findBy(rowsOf(books, MODULE), '备件编号', code)
}
