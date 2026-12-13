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

export const MODULE = 'freshwater'
export const ENTITY = '淡水记录'
export const NAME = '淡水记录'
export const OPERATION_TERM = '标记偏低'
export const FIELDS = ['淡水编号', '船舶编号', '淡水舱位', '存量吨数', '补充时间', '记录人', '备注']
export const REQUIRED_FIELDS = ['淡水编号', '船舶编号', '淡水舱位']
export const STATUS_ORDER = ['充足', '偏低', '已补充', '已异常']
export const ACTION_RULES: Record<string, string> = { 标记偏低: '偏低', 登记补充: '已补充', 标记异常: '已异常' }
export const TERMINAL_STATUSES = ['已补充', '已异常']
export const ABNORMAL_STATUSES = ['已异常']

/** 低于这个存量就进入偏低状态。 */
export const LOW_LEVEL_TONS = 20
/** 一次补充按这个吨数入账。 */
export const REFILL_TONS = 30

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 淡水记录必须挂在已登记船舶上，存量吨数要能参与偏低判定。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['淡水编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('淡水编号须为四位字母加四位数字，例如 FRES-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  if (isBlank(values['存量吨数'])) problems.push('缺少必填字段：存量吨数')
  else if (!Number.isFinite(Number(values['存量吨数'])) || Number(values['存量吨数']) < 0) {
    problems.push('存量吨数必须是不小于 0 的数字')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '淡水编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`淡水编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function canApply(row: EntryRow, action: string, _ctx: ActionContext): string {
  const tons = numeric(row, '存量吨数')
  if (action === '标记偏低') {
    if (row.status !== '充足') return `淡水记录当前为「${row.status}」，只有充足的记录可以标记偏低`
    if (!Number.isFinite(tons)) return '存量吨数必须先填成数字'
    if (tons >= LOW_LEVEL_TONS) return `存量 ${tons} 吨不低于 ${LOW_LEVEL_TONS} 吨阈值，不能标记偏低`
    return ''
  }
  if (action === '登记补充') {
    if (row.status !== '偏低') return `淡水记录当前为「${row.status}」，只有偏低的记录可以登记补充`
    if (!Number.isFinite(tons)) return '存量吨数必须先填成数字'
    return ''
  }
  if (action === '标记异常') {
    if (row.status === '已异常') return '淡水记录已经是异常状态'
    if (!text(row, '备注').trim()) return '标记异常要在备注里写明异常原因'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '淡水编号')
  const vessel = text(row, '船舶编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const patch: Record<string, string> = { status: target }
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '登记补充') {
    const before = numeric(row, '存量吨数')
    const after = Math.round((before + REFILL_TONS) * 100) / 100
    patch.存量吨数 = String(after)
    patch.补充时间 = ctx.now
    detail += `，存量由 ${before} 吨补到 ${after} 吨`
  }
  const next = applyFlags(stamp({ ...row, ...patch }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  if (action === '标记异常') {
    const sourceNote = `来源淡水 ${code}`
    const existing = findBySource(rowsOf(ctx.books, 'watch'), sourceNote)
    if (existing) {
      detail += `；值班日志 ${text(existing, '日志编号')} 已存在，不再重复生成`
    } else {
      const draft = {
        船舶编号: vessel,
        值班时段: '待补录',
        值班人: text(row, '记录人') || ctx.actor,
        当班事项: `${text(row, '淡水舱位')}淡水异常`,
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

/** 淡水台账指标：总存量与偏低舱位数量。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  return {
    淡水记录总数: rows.length,
    偏低淡水记录: countStatus(rows, '偏低'),
    已补充淡水记录: countStatus(rows, '已补充'),
    已异常淡水记录: countStatus(rows, '已异常'),
    合计存量吨数: Math.round(rows.reduce((sum, row) => sum + (numeric(row, '存量吨数') || 0), 0) * 100) / 100,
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
  return findBy(rowsOf(books, MODULE), '淡水编号', code)
}
