import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  findBy,
  isBlank,
  patchWhere,
  receiptNo,
  rowsOf,
  stamp,
  text,
  touch,
} from './shared.ts'

export const MODULE = 'cabin'
export const ENTITY = '机舱设备'
export const NAME = '机舱设备'
export const OPERATION_TERM = '启用设备'
export const FIELDS = ['设备编号', '设备名称', '所属船舶', '安装位置', '额定参数', '责任人', '备注']
export const REQUIRED_FIELDS = ['设备编号', '设备名称', '所属船舶']
export const STATUS_ORDER = ['待启用', '运行中', '停用中', '已拆解']
export const ACTION_RULES: Record<string, string> = { 启用设备: '运行中', 停用设备: '停用中', 拆解设备: '已拆解' }
export const TERMINAL_STATUSES = ['已拆解']
export const ABNORMAL_STATUSES = ['停用中', '已拆解']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 设备必须挂在已登记的船舶上，且同船不能出现重复设备编号。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['设备编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('设备编号须为四位字母加四位数字，例如 CABI-0001')
  const vessel = String(values['所属船舶'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`所属船舶 ${vessel} 没有在船舶登记中找到`)
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '设备编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`设备编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 启用要求所属船舶可承接巡检且设备没有未关闭缺陷；停用与拆解各有前置。 */
export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const code = text(row, '设备编号')
  const vesselCode = text(row, '所属船舶')
  if (action === '启用设备') {
    if (row.status !== '待启用') return `设备当前为「${row.status}」，只有待启用的设备可以启用`
    const vessel = findBy(rowsOf(ctx.books, 'vessel'), '船舶编号', vesselCode)
    if (!vessel) return `所属船舶 ${vesselCode} 不存在，无法启用`
    if (vessel.status === '已停航') return `所属船舶 ${vesselCode} 已停航，不能启用设备`
    const open = rowsOf(ctx.books, 'defect').filter(
      (defect) => text(defect, '设备编号') === code && defect.status !== '已关闭',
    )
    if (open.length) return `设备还有 ${open.length} 条未关闭缺陷（${open.map((d) => text(d, '缺陷编号')).join('、')}）`
    return ''
  }
  if (action === '停用设备') {
    if (row.status !== '运行中') return `设备当前为「${row.status}」，只有运行中的设备可以停用`
    const alarms = rowsOf(ctx.books, 'alarm').filter(
      (alarm) => text(alarm, '设备编号') === code && alarm.status !== '已解除',
    )
    if (alarms.length) return `设备还有 ${alarms.length} 条未解除报警（${alarms.map((a) => text(a, '报警编号')).join('、')}）`
    return ''
  }
  if (action === '拆解设备') {
    if (row.status !== '停用中') return `设备当前为「${row.status}」，只有停用中的设备可以拆解`
    const defects = rowsOf(ctx.books, 'defect').filter((defect) => text(defect, '设备编号') === code)
    const openWork = rowsOf(ctx.books, 'work').filter(
      (order) =>
        defects.some((defect) => text(defect, '缺陷编号') === text(order, '缺陷编号')) &&
        (order.status === '待派工' || order.status === '修理中'),
    )
    if (openWork.length) return `设备还有 ${openWork.length} 张未完工修理单（${openWork.map((w) => text(w, '修理单号')).join('、')}）`
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY}「${text(row, '设备名称')}」转为「${target}」`
  if (action === '拆解设备') {
    const code = text(row, '设备编号')
    const match = (defect: EntryRow) => text(defect, '设备编号') === code && defect.status !== '已关闭'
    const patch = (defect: EntryRow) => applyFlags(touch(defect, ctx, receipt, { status: '已关闭' }), ['已关闭'], [])
    const closed = patchWhere(rowsOf(ctx.books, 'defect'), match, patch)
    if (closed.changed) {
      effects.push({
        module: 'defect',
        apply: (rows: EntryRow[]) => patchWhere(rows, match, patch).rows,
        note: `拆解后关闭该设备 ${closed.changed} 条遗留缺陷`,
      })
      detail += `，并关闭 ${closed.changed} 条遗留缺陷`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 设备台账指标：运行中占比与带未解除报警的设备数。 */
export function derive(rows: EntryRow[], books: Books, _now: string): Record<string, number> {
  const alarms = rowsOf(books, 'alarm')
  const withAlarm = rows.filter((device) =>
    alarms.some((alarm) => text(alarm, '设备编号') === text(device, '设备编号') && alarm.status !== '已解除'),
  ).length
  return {
    设备总数: rows.length,
    运行中设备: countStatus(rows, '运行中'),
    停用中设备: countStatus(rows, '停用中'),
    带未解除报警设备: withAlarm,
    运行中占比: rows.length ? Math.round((countStatus(rows, '运行中') / rows.length) * 100) : 0,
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
  return findBy(rowsOf(books, MODULE), '设备编号', code)
}
