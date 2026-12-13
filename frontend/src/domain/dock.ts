import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  findBy,
  isBlank,
  numeric,
  patchWhere,
  receiptNo,
  rowsOf,
  stamp,
  text,
  touch,
} from './shared.ts'

export const MODULE = 'dock'
export const ENTITY = '坞修单'
export const NAME = '坞修记录'
export const OPERATION_TERM = '开始坞修'
export const FIELDS = ['坞修单号', '船舶编号', '坞修项目', '计划工期', '承修单位', '验收结论', '备注']
export const REQUIRED_FIELDS = ['坞修单号', '船舶编号', '坞修项目']
export const STATUS_ORDER = ['待安排', '坞修中', '已完工', '已验收']
export const ACTION_RULES: Record<string, string> = { 开始坞修: '坞修中', 登记完工: '已完工', 验收坞修: '已验收' }
export const TERMINAL_STATUSES = ['已验收']
export const ABNORMAL_STATUSES: string[] = []

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 坞修单必须挂在已登记船舶上，计划工期要能参与排期核对。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['坞修单号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('坞修单号须为四位字母加四位数字，例如 DOCK-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  if (!isBlank(values['计划工期'])) {
    const days = Number(values['计划工期'])
    if (!Number.isInteger(days) || days <= 0) problems.push('计划工期必须是大于 0 的整天数')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '坞修单号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`坞修单号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 坞修只在在港船舶上开工；同一艘船不能同时有两张坞修中单。 */
export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const vessel = text(row, '船舶编号')
  if (action === '开始坞修') {
    if (row.status !== '待安排') return `坞修单当前为「${row.status}」，只有待安排的坞修单可以开工`
    const ship = findBy(rowsOf(ctx.books, 'vessel'), '船舶编号', vessel)
    if (!ship) return `船舶编号 ${vessel} 不存在`
    if (ship.status !== '在港') return `船舶当前为「${ship.status}」，登记在港后才能开工`
    const twin = rowsOf(ctx.books, MODULE).find(
      (other) =>
        Number(other.id) !== Number(row.id) &&
        text(other, '船舶编号') === vessel &&
        other.status === '坞修中',
    )
    if (twin) return `该船已有坞修单 ${text(twin, '坞修单号')} 在修`
    return ''
  }
  if (action === '登记完工') {
    if (row.status !== '坞修中') return `坞修单当前为「${row.status}」，只有坞修中的坞修单可以完工`
    if (!text(row, '承修单位')) return '登记完工前要写明承修单位'
    return ''
  }
  if (action === '验收坞修') {
    if (row.status !== '已完工') return `坞修单当前为「${row.status}」，只有已完工的坞修单可以验收`
    if (!text(row, '验收结论')) return '验收前要写明验收结论'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '坞修单号')
  const vessel = text(row, '船舶编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '开始坞修') {
    const match = (device: EntryRow) => text(device, '所属船舶') === vessel && device.status === '运行中'
    const patch = (device: EntryRow) =>
      applyFlags(touch(device, ctx, receipt, { status: '停用中' }), ['已拆解'], ['停用中', '已拆解'])
    const parked = patchWhere(rowsOf(ctx.books, 'cabin'), match, patch)
    if (parked.changed) {
      effects.push({
        module: 'cabin',
        apply: (rows: EntryRow[]) => patchWhere(rows, match, patch).rows,
        note: `坞修期间停用该船 ${parked.changed} 台运行中设备`,
      })
      detail += `；已停用该船 ${parked.changed} 台运行中设备`
    }
    const routeMatch = (route: EntryRow) => text(route, '所属船舶') === vessel && route.status === '已启用'
    const routePatch = (route: EntryRow) =>
      applyFlags(touch(route, ctx, receipt, { status: '已停用' }), ['已替代'], ['已停用', '已替代'])
    const paused = patchWhere(rowsOf(ctx.books, 'route'), routeMatch, routePatch)
    if (paused.changed) {
      effects.push({
        module: 'route',
        apply: (rows: EntryRow[]) => patchWhere(rows, routeMatch, routePatch).rows,
        note: `坞修期间停用该船 ${paused.changed} 条路线`,
      })
      detail += `，并停用 ${paused.changed} 条路线`
    }
  }
  if (action === '验收坞修') {
    const match = (device: EntryRow) => text(device, '所属船舶') === vessel && device.status === '停用中'
    const patch = (device: EntryRow) =>
      applyFlags(touch(device, ctx, receipt, { status: '运行中' }), ['已拆解'], ['停用中', '已拆解'])
    const restored = patchWhere(rowsOf(ctx.books, 'cabin'), match, patch)
    if (restored.changed) {
      effects.push({
        module: 'cabin',
        apply: (rows: EntryRow[]) => patchWhere(rows, match, patch).rows,
        note: `验收后恢复该船 ${restored.changed} 台设备运行`,
      })
      detail += `；已恢复该船 ${restored.changed} 台设备运行`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 坞修台账指标：在修单数与累计计划工期。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  return {
    坞修单总数: rows.length,
    坞修中坞修单: countStatus(rows, '坞修中'),
    已完工坞修单: countStatus(rows, '已完工'),
    已验收坞修单: countStatus(rows, '已验收'),
    累计计划工期: rows.reduce((sum, row) => sum + (numeric(row, '计划工期') || 0), 0),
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
  return findBy(rowsOf(books, MODULE), '坞修单号', code)
}
