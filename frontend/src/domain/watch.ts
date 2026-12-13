import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  findBy,
  isBlank,
  receiptNo,
  rowsOf,
  stamp,
  text,
} from './shared.ts'
import { findBySource, handoverDraft } from './links.ts'

export const MODULE = 'watch'
export const ENTITY = '值班日志'
export const NAME = '值班日志'
export const OPERATION_TERM = '提交日志'
export const FIELDS = ['日志编号', '船舶编号', '值班时段', '值班人', '当班事项', '异常摘要', '备注']
export const REQUIRED_FIELDS = ['日志编号', '船舶编号', '值班时段']
export const STATUS_ORDER = ['待提交', '已提交', '已审阅', '已退回']
export const ACTION_RULES: Record<string, string> = { 提交日志: '已提交', 审阅日志: '已审阅', 退回日志: '已退回' }
export const TERMINAL_STATUSES = ['已审阅']
export const ABNORMAL_STATUSES = ['已退回']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const SHIFT_PATTERN = /^\d{2}:\d{2}-\d{2}:\d{2}$/

/** 日志必须挂在已登记船舶上，值班时段要能参与排班核对。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['日志编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('日志编号须为四位字母加四位数字，例如 WATC-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  const shift = String(values['值班时段'] ?? '').trim()
  if (shift && !SHIFT_PATTERN.test(shift)) problems.push('值班时段须写成 08:00-16:00 这种起止格式')
  if (isBlank(values['值班人'])) problems.push('缺少必填字段：值班人')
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

/** 该船未解除报警必须写进异常摘要，否则日志不能提交。 */
export function openAlarms(books: Books, vesselCode: string): EntryRow[] {
  const devices = rowsOf(books, 'cabin')
    .filter((device) => text(device, '所属船舶') === vesselCode)
    .map((device) => text(device, '设备编号'))
  return rowsOf(books, 'alarm').filter(
    (alarm) => devices.includes(text(alarm, '设备编号')) && alarm.status !== '已解除',
  )
}

export function openDefects(books: Books, vesselCode: string): EntryRow[] {
  const devices = rowsOf(books, 'cabin')
    .filter((device) => text(device, '所属船舶') === vesselCode)
    .map((device) => text(device, '设备编号'))
  return rowsOf(books, 'defect').filter(
    (defect) => devices.includes(text(defect, '设备编号')) && defect.status !== '已关闭',
  )
}

export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const vessel = text(row, '船舶编号')
  if (action === '提交日志') {
    if (row.status !== '待提交' && row.status !== '已退回') {
      return `日志当前为「${row.status}」，只有待提交或已退回的日志可以提交`
    }
    const alarms = openAlarms(ctx.books, vessel)
    if (alarms.length && !text(row, '异常摘要').trim()) {
      return `该船还有 ${alarms.length} 条未解除报警（${alarms.map((a) => text(a, '报警编号')).join('、')}），异常摘要不能为空`
    }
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
  const vessel = text(row, '船舶编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '提交日志') {
    const sourceNote = `来源日志 ${code}`
    const existing = findBySource(rowsOf(ctx.books, 'handover'), sourceNote)
    if (existing) {
      detail += `；交接单 ${text(existing, '交接单号')} 已存在，不再重复生成`
    } else {
      const alarms = openAlarms(ctx.books, vessel)
      const defects = openDefects(ctx.books, vessel)
      const items = [
        ...alarms.map((alarm) => `${text(alarm, '报警编号')} ${text(alarm, '报警类型')}`),
        ...defects.map((defect) => `${text(defect, '缺陷编号')} ${text(defect, '缺陷描述')}`),
      ]
      const draft = {
        船舶编号: vessel,
        班次名称: `${text(row, '值班时段')} ${text(row, '值班人')}`,
        交班人: text(row, '值班人'),
        接班人: ctx.actor.trim() && ctx.actor.trim() !== text(row, '值班人') ? ctx.actor.trim() : '',
        遗留事项: items.length ? items.join('；') : '本班无遗留事项',
        备注: sourceNote,
      }
      effects.push({
        module: 'handover',
        apply: (rows: EntryRow[]) =>
          findBySource(rows, sourceNote) ? rows : [...rows, handoverDraft(rows, ctx, draft)],
        note: `生成待交接交接单，遗留事项 ${items.length} 条`,
      })
      detail += `；已生成待交接交接单，遗留事项 ${items.length} 条`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 值班台账指标：已提交待审阅数量与当班遗留报警总数。 */
export function derive(rows: EntryRow[], books: Books, _now: string): Record<string, number> {
  const pending = rows.filter((row) => row.status === '已提交')
  const carried = rows.reduce((sum, row) => sum + openAlarms(books, text(row, '船舶编号')).length, 0)
  return {
    日志总数: rows.length,
    已提交日志: pending.length,
    已审阅日志: countStatus(rows, '已审阅'),
    已退回日志: countStatus(rows, '已退回'),
    当班遗留报警: carried,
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
