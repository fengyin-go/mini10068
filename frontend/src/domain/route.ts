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

export const MODULE = 'route'
export const ENTITY = '路线'
export const NAME = '巡检路线'
export const OPERATION_TERM = '启用路线'
export const FIELDS = ['路线编号', '路线名称', '所属船舶', '巡检点数', '预计时长', '维护人', '备注']
export const REQUIRED_FIELDS = ['路线编号', '路线名称', '所属船舶']
export const STATUS_ORDER = ['待启用', '已启用', '已停用', '已替代']
export const ACTION_RULES: Record<string, string> = { 启用路线: '已启用', 停用路线: '已停用', 替代路线: '已替代' }
export const TERMINAL_STATUSES = ['已替代']
export const ABNORMAL_STATUSES = ['已停用', '已替代']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const REPLACEMENT = /替代[:：]\s*([A-Z]{4}-\d{4})/i

/** 路线点数与时长必须是正数，且不能超过该船运行中设备的台数。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['路线编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('路线编号须为四位字母加四位数字，例如 ROUT-0001')
  const vessel = String(values['所属船舶'] ?? '').trim().toUpperCase()
  const points = Number(values['巡检点数'])
  if (!isBlank(values['巡检点数']) && (!Number.isInteger(points) || points <= 0)) {
    problems.push('巡检点数必须是大于 0 的整数')
  }
  const minutes = Number(values['预计时长'])
  if (!isBlank(values['预计时长']) && (!Number.isFinite(minutes) || minutes <= 0)) {
    problems.push('预计时长必须是大于 0 的分钟数')
  }
  if (books) {
    if (vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
      problems.push(`所属船舶 ${vessel} 没有在船舶登记中找到`)
    }
    if (vessel && Number.isInteger(points) && points > 0) {
      const running = rowsOf(books, 'cabin').filter(
        (device) => text(device, '所属船舶') === vessel && device.status === '运行中',
      ).length
      if (running && points > running) {
        problems.push(`巡检点数 ${points} 超过该船运行中设备 ${running} 台`)
      }
    }
    if (code) {
      const clash = rowsOf(books, MODULE).find(
        (row) => text(row, '路线编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
      )
      if (clash) problems.push(`路线编号 ${code} 已登记在另一条记录上`)
    }
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 同一艘船同名路线只能有一条在用；替代必须写明接替的路线编号。 */
export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const code = text(row, '路线编号')
  const vessel = text(row, '所属船舶')
  if (action === '启用路线') {
    if (row.status !== '待启用' && row.status !== '已停用') {
      return `路线当前为「${row.status}」，只有待启用或已停用的路线可以启用`
    }
    const ship = findBy(rowsOf(ctx.books, 'vessel'), '船舶编号', vessel)
    if (!ship) return `所属船舶 ${vessel} 不存在`
    if (ship.status === '已停航') return `所属船舶 ${vessel} 已停航，不能启用路线`
    const twin = rowsOf(ctx.books, MODULE).find(
      (other) =>
        Number(other.id) !== Number(row.id) &&
        text(other, '所属船舶') === vessel &&
        text(other, '路线名称') === text(row, '路线名称') &&
        other.status === '已启用',
    )
    if (twin) return `该船已有同名路线 ${text(twin, '路线编号')} 在用`
    return ''
  }
  if (action === '停用路线') {
    return row.status === '已启用' ? '' : `路线当前为「${row.status}」，只有已启用的路线可以停用`
  }
  if (action === '替代路线') {
    if (row.status !== '已启用') return `路线当前为「${row.status}」，只有已启用的路线可以被替代`
    const match = text(row, '备注').match(REPLACEMENT)
    if (!match) return '备注里要写明接替路线，格式为「替代:ROUT-0002」'
    const successor = findBy(rowsOf(ctx.books, MODULE), '路线编号', match[1].toUpperCase())
    if (!successor) return `接替路线 ${match[1].toUpperCase()} 不存在`
    if (successor.status === '已替代') return `接替路线 ${match[1].toUpperCase()} 本身已被替代`
    if (text(successor, '所属船舶') !== vessel) return `接替路线 ${match[1].toUpperCase()} 不属于同一艘船`
    if (code === text(successor, '路线编号')) return '接替路线不能是本路线自己'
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
  let detail = `${ENTITY}「${text(row, '路线名称')}」转为「${target}」`
  if (action === '替代路线') {
    const match = text(row, '备注').match(REPLACEMENT)
    const successorCode = match ? match[1].toUpperCase() : ''
    const hit = (other: EntryRow) => text(other, '路线编号') === successorCode && other.status !== '已启用'
    const patch = (other: EntryRow) =>
      applyFlags(touch(other, ctx, receipt, { status: '已启用' }), TERMINAL_STATUSES, ABNORMAL_STATUSES)
    const swapped = patchWhere(rowsOf(ctx.books, MODULE), hit, patch)
    if (swapped.changed) {
      effects.push({
        module: MODULE,
        apply: (rows: EntryRow[]) => patchWhere(rows, hit, patch).rows,
        note: `接替路线 ${successorCode} 转为已启用`,
      })
      detail += `，并把接替路线 ${successorCode} 转为已启用`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 路线覆盖：已启用路线的巡检点数占该船运行中设备的比例。 */
export function derive(rows: EntryRow[], books: Books, _now: string): Record<string, number> {
  const devices = rowsOf(books, 'cabin')
  const active = rows.filter((route) => route.status === '已启用')
  const points = active.reduce((sum, route) => sum + (numeric(route, '巡检点数') || 0), 0)
  const running = devices.filter((device) => device.status === '运行中').length
  return {
    路线总数: rows.length,
    已启用路线: active.length,
    已停用路线: countStatus(rows, '已停用'),
    在用巡检点数: points,
    设备覆盖百分比: running ? Math.min(100, Math.round((points / running) * 100)) : 0,
    平均预计时长: rows.length
      ? Math.round(rows.reduce((sum, route) => sum + (numeric(route, '预计时长') || 0), 0) / rows.length)
      : 0,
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
  return findBy(rowsOf(books, MODULE), '路线编号', code)
}
