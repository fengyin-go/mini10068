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
import { findBySource, watchDraft } from './links.ts'

export const MODULE = 'waste'
export const ENTITY = '废弃物'
export const NAME = '废弃物记录'
export const OPERATION_TERM = '登记暂存'
export const FIELDS = ['废弃物编号', '船舶编号', '废弃物类型', '数量', '处置方式', '记录人', '备注']
export const REQUIRED_FIELDS = ['废弃物编号', '船舶编号', '废弃物类型']
export const STATUS_ORDER = ['待处置', '已暂存', '已交接', '已异常']
export const ACTION_RULES: Record<string, string> = { 登记暂存: '已暂存', 确认交接: '已交接', 标记异常: '已异常' }
export const TERMINAL_STATUSES = ['已交接', '已异常']
export const ABNORMAL_STATUSES = ['已异常']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 废弃物必须挂在已登记船舶上，数量要能参与岸上接收核对。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['废弃物编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('废弃物编号须为四位字母加四位数字，例如 WAST-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  if (isBlank(values['数量'])) problems.push('缺少必填字段：数量')
  else if (!Number.isFinite(Number(values['数量'])) || Number(values['数量']) <= 0) {
    problems.push('数量必须是大于 0 的数值')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '废弃物编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`废弃物编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function canApply(row: EntryRow, action: string, _ctx: ActionContext): string {
  if (action === '登记暂存') {
    if (row.status !== '待处置') return `废弃物当前为「${row.status}」，只有待处置的废弃物可以暂存`
    if (!text(row, '处置方式')) return '登记暂存前要写明处置方式'
    return ''
  }
  if (action === '确认交接') {
    if (row.status !== '已暂存') return `废弃物当前为「${row.status}」，只有已暂存的废弃物可以交接`
    if (!(numeric(row, '数量') > 0)) return '交接数量必须大于 0'
    return ''
  }
  if (action === '标记异常') {
    if (row.status === '已异常') return '废弃物已经是异常状态'
    if (!text(row, '备注').trim()) return '标记异常要在备注里写明异常原因'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '废弃物编号')
  const vessel = text(row, '船舶编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const patch: Record<string, string> = { status: target }
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '确认交接') {
    patch.备注 = `${text(row, '备注') ? `${text(row, '备注')}；` : ''}岸上回执 ${ctx.now.slice(0, 10)}`
    detail += `，已留存岸上回执 ${ctx.now.slice(0, 10)}`
  }
  const next = applyFlags(stamp({ ...row, ...patch }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  if (action === '标记异常') {
    const sourceNote = `来源废弃物 ${code}`
    const existing = findBySource(rowsOf(ctx.books, 'watch'), sourceNote)
    if (existing) {
      detail += `；值班日志 ${text(existing, '日志编号')} 已存在，不再重复生成`
    } else {
      const draft = {
        船舶编号: vessel,
        值班时段: '待补录',
        值班人: text(row, '记录人') || ctx.actor,
        当班事项: `${text(row, '废弃物类型')}处置异常`,
        异常摘要: `${code} ${text(row, '备注')}`,
        备注: sourceNote,
      }
      effects.push({
        module: 'watch',
        apply: (rows: EntryRow[]) =>
          findBySource(rows, sourceNote) ? rows : [...rows, watchDraft(rows, ctx, draft)],
        note: `生成待提交值班日志「${draft.当班事项}」`,
      })
      detail += `；已生成待提交值班日志「${draft.当班事项}」`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 废弃物台账指标：待处置量与已交接量。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  const pending = rows.filter((row) => row.status === '待处置' || row.status === '已暂存')
  const handed = rows.filter((row) => row.status === '已交接')
  return {
    废弃物总数: rows.length,
    已暂存废弃物: countStatus(rows, '已暂存'),
    已交接废弃物: handed.length,
    已异常废弃物: countStatus(rows, '已异常'),
    待处置数量: Math.round(pending.reduce((sum, row) => sum + (numeric(row, '数量') || 0), 0) * 100) / 100,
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
  return findBy(rowsOf(books, MODULE), '废弃物编号', code)
}
