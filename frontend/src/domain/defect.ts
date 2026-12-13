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
import { findBySource, workDraft } from './links.ts'

export const MODULE = 'defect'
export const ENTITY = '缺陷'
export const NAME = '缺陷记录'
export const OPERATION_TERM = '提交评估'
export const FIELDS = ['缺陷编号', '设备编号', '缺陷描述', '严重程度', '发现时间', '发现人', '备注']
export const REQUIRED_FIELDS = ['缺陷编号', '设备编号', '缺陷描述']
export const STATUS_ORDER = ['待评估', '已评估', '已修理', '已关闭']
export const ACTION_RULES: Record<string, string> = { 提交评估: '已评估', 登记修理: '已修理', 关闭缺陷: '已关闭' }
export const TERMINAL_STATUSES = ['已关闭']
export const ABNORMAL_STATUSES: string[] = []
export const SEVERITIES = ['一般', '严重', '紧急']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 缺陷必须挂在真实设备上，严重程度只能是三档之一。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['缺陷编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('缺陷编号须为四位字母加四位数字，例如 DEFE-0001')
  const device = String(values['设备编号'] ?? '').trim().toUpperCase()
  if (books && device && !findBy(rowsOf(books, 'cabin'), '设备编号', device)) {
    problems.push(`设备编号 ${device} 没有在机舱设备中找到`)
  }
  if (!isBlank(values['严重程度']) && !SEVERITIES.includes(String(values['严重程度']).trim())) {
    problems.push(`严重程度只能是 ${SEVERITIES.join('、')}`)
  }
  if (!isBlank(values['发现时间']) && !isDate(String(values['发现时间']))) {
    problems.push('发现时间须为可排序的日期或时间戳')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '缺陷编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`缺陷编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 该缺陷名下还没完工的修理单。 */
export function openOrders(books: Books, defectCode: string): EntryRow[] {
  return rowsOf(books, 'work').filter(
    (order) => text(order, '缺陷编号') === defectCode && (order.status === '待派工' || order.status === '修理中'),
  )
}

export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const code = text(row, '缺陷编号')
  if (action === '提交评估') {
    if (row.status !== '待评估') return `缺陷当前为「${row.status}」，只有待评估的缺陷可以提交评估`
    if (!SEVERITIES.includes(text(row, '严重程度'))) return '提交评估前要写明严重程度'
    return ''
  }
  if (action === '登记修理') {
    if (row.status !== '已评估') return `缺陷当前为「${row.status}」，只有已评估的缺陷可以登记修理`
    const open = openOrders(ctx.books, code)
    if (open.length) return `还有 ${open.length} 张修理单未完工（${open.map((o) => text(o, '修理单号')).join('、')}）`
    return ''
  }
  if (action === '关闭缺陷') {
    if (row.status !== '已修理') return `缺陷当前为「${row.status}」，只有已修理的缺陷可以关闭`
    const alarms = rowsOf(ctx.books, 'alarm').filter(
      (alarm) => text(alarm, '设备编号') === text(row, '设备编号') && alarm.status !== '已解除',
    )
    if (alarms.length) {
      return `设备还有 ${alarms.length} 条未解除报警（${alarms.map((a) => text(a, '报警编号')).join('、')}），不能关闭缺陷`
    }
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '缺陷编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '提交评估' && text(row, '严重程度') !== '一般') {
    const sourceNote = `来源缺陷 ${code}`
    const existing = findBySource(rowsOf(ctx.books, 'work'), sourceNote)
    if (existing) {
      detail += `；修理单 ${text(existing, '修理单号')} 已存在，不再重复生成`
    } else {
      const device = findBy(rowsOf(ctx.books, 'cabin'), '设备编号', text(row, '设备编号'))
      const owner = device ? text(device, '责任人') : ''
      const draft = {
        缺陷编号: code,
        修理内容: `处理${device ? text(device, '设备名称') : text(row, '设备编号')}：${text(row, '缺陷描述')}`,
        承修人: owner || ctx.actor,
        备注: sourceNote,
      }
      effects.push({
        module: 'work',
        apply: (rows: EntryRow[]) =>
          findBySource(rows, sourceNote) ? rows : [...rows, workDraft(rows, ctx, draft)],
        note: `生成待派工修理单「${draft.修理内容}」`,
      })
      detail += `；已生成待派工修理单「${draft.修理内容}」`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 缺陷台账指标：未关闭数量与严重及以上占比。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  const open = rows.filter((row) => row.status !== '已关闭')
  const heavy = open.filter((row) => text(row, '严重程度') !== '一般')
  return {
    缺陷总数: rows.length,
    已评估缺陷: countStatus(rows, '已评估'),
    已修理缺陷: countStatus(rows, '已修理'),
    已关闭缺陷: countStatus(rows, '已关闭'),
    未关闭缺陷: open.length,
    严重及以上未关闭: heavy.length,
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
  return findBy(rowsOf(books, MODULE), '缺陷编号', code)
}
