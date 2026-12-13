import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  findBy,
  isBlank,
  isDate,
  receiptNo,
  rowsOf,
  stamp,
  text,
} from './shared.ts'

export const MODULE = 'visitor'
export const ENTITY = '登船记录'
export const NAME = '登船登记'
export const OPERATION_TERM = '核验登船'
export const FIELDS = ['登船编号', '船舶编号', '访客姓名', '来访事由', '登船时间', '离船时间', '备注']
export const REQUIRED_FIELDS = ['登船编号', '船舶编号', '访客姓名']
export const STATUS_ORDER = ['待核验', '已登船', '已离船', '已拒绝']
export const ACTION_RULES: Record<string, string> = { 核验登船: '已登船', 登记离船: '已离船', 拒绝登船: '已拒绝' }
export const TERMINAL_STATUSES = ['已离船', '已拒绝']
export const ABNORMAL_STATUSES = ['已拒绝']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 登船记录必须挂在已登记船舶上，时间要能参与在船时长计算。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['登船编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('登船编号须为四位字母加四位数字，例如 VISI-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  for (const field of ['登船时间', '离船时间']) {
    if (!isBlank(values[field]) && !isDate(String(values[field]))) {
      problems.push(`${field}须为可排序的日期或时间戳`)
    }
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '登船编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`登船编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

function minutesBetween(from: string, to: string): number {
  const left = Date.parse(from)
  const right = Date.parse(to)
  return Number.isFinite(left) && Number.isFinite(right) ? Math.round((right - left) / 60000) : Number.NaN
}

export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const vessel = text(row, '船舶编号')
  if (action === '核验登船') {
    if (row.status !== '待核验') return `登船记录当前为「${row.status}」，只有待核验的记录可以核验`
    const ship = findBy(rowsOf(ctx.books, 'vessel'), '船舶编号', vessel)
    if (!ship) return `船舶编号 ${vessel} 不存在`
    if (ship.status === '已停航') return `船舶 ${vessel} 已停航，不能核验登船`
    if (!text(row, '来访事由')) return '核验登船前要写明来访事由'
    return ''
  }
  if (action === '登记离船') {
    if (row.status !== '已登船') return `登船记录当前为「${row.status}」，只有已登船的记录可以离船`
    const board = text(row, '登船时间')
    if (!board) return '登记离船前要有登船时间'
    const leave = text(row, '离船时间') || ctx.now
    const minutes = minutesBetween(board, leave)
    if (Number.isNaN(minutes)) return '登船时间无法解析，先修订后再离船'
    if (minutes < 0) return `离船时间早于登船时间 ${Math.abs(minutes)} 分钟`
    return ''
  }
  if (action === '拒绝登船') {
    if (row.status !== '待核验') return `登船记录当前为「${row.status}」，只有待核验的记录可以拒绝`
    if (!text(row, '备注').trim()) return '拒绝登船要在备注里写明拒绝原因'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '登船编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const patch: Record<string, string> = { status: target }
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '核验登船' && !text(row, '登船时间')) patch.登船时间 = ctx.now
  if (action === '登记离船') {
    const leave = text(row, '离船时间') || ctx.now
    patch.离船时间 = leave
    const minutes = minutesBetween(text(row, '登船时间'), leave)
    detail += `，在船 ${Number.isFinite(minutes) ? minutes : 0} 分钟`
  }
  const next = applyFlags(stamp({ ...row, ...patch }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects: [], detail }
}

/** 登船台账指标：在船人数与已离船人数。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  return {
    登船总数: rows.length,
    已登船登船记录: countStatus(rows, '已登船'),
    已离船登船记录: countStatus(rows, '已离船'),
    已拒绝登船记录: countStatus(rows, '已拒绝'),
    在船人数: countStatus(rows, '已登船'),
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
  return findBy(rowsOf(books, MODULE), '登船编号', code)
}
