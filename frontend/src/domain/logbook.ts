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

export const MODULE = 'logbook'
export const ENTITY = '航海日志'
export const NAME = '航海日志'
export const OPERATION_TERM = '提交日志'
export const FIELDS = ['日志编号', '船舶编号', '航次编号', '记录时间', '航位描述', '记录人', '备注']
export const REQUIRED_FIELDS = ['日志编号', '船舶编号', '航次编号']
export const STATUS_ORDER = ['待提交', '已提交', '已审阅', '已退回']
export const ACTION_RULES: Record<string, string> = { 提交日志: '已提交', 审阅日志: '已审阅', 退回日志: '已退回' }
export const TERMINAL_STATUSES = ['已审阅']
export const ABNORMAL_STATUSES = ['已退回']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const VOYAGE_PATTERN = /^V\d{4}$/

/** 航海日志必须挂在已登记船舶上，航次编号与航位描述要能参与航次核对。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['日志编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('日志编号须为四位字母加四位数字，例如 LOGB-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  const voyage = String(values['航次编号'] ?? '').trim().toUpperCase()
  if (voyage && !VOYAGE_PATTERN.test(voyage)) problems.push('航次编号须为 V 加四位数字，例如 V2612')
  if (isBlank(values['航位描述'])) problems.push('缺少必填字段：航位描述')
  if (!isBlank(values['记录时间']) && !isDate(String(values['记录时间']))) {
    problems.push('记录时间须为可排序的日期或时间戳')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '日志编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`日志编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 同一航次同一时点只能有一条待审阅日志；退回必须写明原因。 */
export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const vessel = text(row, '船舶编号')
  if (action === '提交日志') {
    if (row.status !== '待提交' && row.status !== '已退回') {
      return `日志当前为「${row.status}」，只有待提交或已退回的日志可以提交`
    }
    const ship = findBy(rowsOf(ctx.books, 'vessel'), '船舶编号', vessel)
    if (!ship) return `船舶编号 ${vessel} 不存在`
    if (ship.status !== '在航') return `船舶当前为「${ship.status}」，只有航行中的船舶可以提交航海日志`
    if (!text(row, '记录时间')) return '提交前要写明记录时间'
    const twin = rowsOf(ctx.books, MODULE).find(
      (other) =>
        Number(other.id) !== Number(row.id) &&
        text(other, '船舶编号') === vessel &&
        text(other, '航次编号') === text(row, '航次编号') &&
        text(other, '记录时间') === text(row, '记录时间') &&
        other.status !== '已退回',
    )
    if (twin) return `该航次同一时点已有日志 ${text(twin, '日志编号')}`
    return ''
  }
  if (action === '审阅日志') {
    return row.status === '已提交' ? '' : `日志当前为「${row.status}」，只有已提交的日志可以审阅`
  }
  if (action === '退回日志') {
    if (row.status !== '已提交') return `日志当前为「${row.status}」，只有已提交的日志可以退回`
    if (!text(row, '备注').trim()) return '退回日志要在备注里写明退回原因'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '日志编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  return {
    ok: true,
    message: `${ENTITY}已${action}，当前状态「${target}」`,
    row: next,
    effects: [],
    detail: `${ENTITY} ${code}（航次 ${text(row, '航次编号')}）转为「${target}」`,
  }
}

/** 航海日志指标：待审阅数量与覆盖的航次数量。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  const voyages = new Set(rows.map((row) => text(row, '航次编号')).filter(Boolean))
  return {
    日志总数: rows.length,
    已提交日志: countStatus(rows, '已提交'),
    已审阅日志: countStatus(rows, '已审阅'),
    已退回日志: countStatus(rows, '已退回'),
    覆盖航次数: voyages.size,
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
  return findBy(rowsOf(books, MODULE), '日志编号', code)
}
