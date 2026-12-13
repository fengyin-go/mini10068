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

export const MODULE = 'handover'
export const ENTITY = '交接单'
export const NAME = '交接班'
export const OPERATION_TERM = '发起交接'
export const FIELDS = ['交接单号', '船舶编号', '班次名称', '交班人', '接班人', '遗留事项', '备注']
export const REQUIRED_FIELDS = ['交接单号', '船舶编号', '班次名称']
export const STATUS_ORDER = ['待交接', '已交接', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = { 发起交接: '已交接', 确认接班: '已确认', 撤回交接: '已撤回' }
export const TERMINAL_STATUSES = ['已确认', '已撤回']
export const ABNORMAL_STATUSES = ['已撤回']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const PREVIOUS_OWNER = /原处理人[:：]\s*([^；;]+)/

/** 交接双方不能是同一个人，班次名称要能区分同一艘船的不同班次。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['交接单号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('交接单号须为四位字母加四位数字，例如 HAND-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  if (isBlank(values['交班人'])) problems.push('缺少必填字段：交班人')
  if (isBlank(values['接班人'])) problems.push('缺少必填字段：接班人')
  if (!isBlank(values['交班人']) && String(values['交班人']).trim() === String(values['接班人'] ?? '').trim()) {
    problems.push('交班人与接班人不能是同一个人')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '交接单号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`交接单号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 该船未解除报警的设备集合：确认接班时责任跟着交接单走。 */
export function vesselOpenAlarms(books: Books, vesselCode: string): EntryRow[] {
  const devices = rowsOf(books, 'cabin')
    .filter((device) => text(device, '所属船舶') === vesselCode)
    .map((device) => text(device, '设备编号'))
  return rowsOf(books, 'alarm').filter(
    (alarm) => devices.includes(text(alarm, '设备编号')) && alarm.status !== '已解除',
  )
}

export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const vessel = text(row, '船舶编号')
  if (action === '发起交接') {
    if (row.status !== '待交接') return `交接单当前为「${row.status}」，只有待交接的交接单可以发起`
    const twin = rowsOf(ctx.books, MODULE).find(
      (other) =>
        Number(other.id) !== Number(row.id) &&
        text(other, '船舶编号') === vessel &&
        text(other, '班次名称') === text(row, '班次名称') &&
        other.status === '已交接',
    )
    if (twin) return `该船同一班次已有交接单 ${text(twin, '交接单号')} 在等待确认`
    return ''
  }
  if (action === '确认接班') {
    if (row.status !== '已交接') return `交接单当前为「${row.status}」，只有已交接的交接单可以确认`
    if (!text(row, '接班人').trim()) return '确认接班前要写明接班人'
    return ''
  }
  if (action === '撤回交接') {
    if (row.status !== '已交接' && row.status !== '已确认') {
      return `交接单当前为「${row.status}」，只有已交接或已确认的交接单可以撤回`
    }
    const tag = `交接单 ${text(row, '交接单号')}`
    const carried = rowsOf(ctx.books, 'alarm').filter((alarm) => text(alarm, '备注').includes(tag))
    const lost = carried.filter((alarm) => !PREVIOUS_OWNER.test(text(alarm, '备注')))
    if (lost.length) {
      return `有 ${lost.length} 条报警（${lost.map((alarm) => text(alarm, '报警编号')).join('、')}）找不到原处理人，不能撤回`
    }
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '交接单号')
  const vessel = text(row, '船舶编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '确认接班') {
    const successor = text(row, '接班人')
    const tag = `交接单 ${code}`
    const devices = rowsOf(ctx.books, 'cabin')
      .filter((device) => text(device, '所属船舶') === vessel)
      .map((device) => text(device, '设备编号'))
    const match = (alarm: EntryRow) =>
      devices.includes(text(alarm, '设备编号')) &&
      alarm.status !== '已解除' &&
      !text(alarm, '备注').includes(tag)
    const patch = (alarm: EntryRow) =>
      applyFlags(
        touch(alarm, ctx, receipt, {
          处理人: successor,
          备注: `${text(alarm, '备注')}；${tag} 接手，原处理人:${text(alarm, '处理人') || '未指派'}`,
        }),
        ['已解除', '已升级'],
        ['已升级'],
      )
    const moved = patchWhere(rowsOf(ctx.books, 'alarm'), match, patch)
    if (moved.changed) {
      effects.push({
        module: 'alarm',
        apply: (rows: EntryRow[]) => patchWhere(rows, match, patch).rows,
        note: `把 ${moved.changed} 条未解除报警转给 ${successor}`,
      })
      detail += `；已把 ${moved.changed} 条未解除报警转给 ${successor}`
    }
  }
  if (action === '撤回交接') {
    const tag = `交接单 ${code}`
    const match = (alarm: EntryRow) => text(alarm, '备注').includes(tag)
    const patch = (alarm: EntryRow) => {
      const previous = text(alarm, '备注').match(PREVIOUS_OWNER)
      const restored = previous ? previous[1].trim() : ''
      const cleaned = text(alarm, '备注').replace(new RegExp(`；${tag}[^；]*`), '')
      return applyFlags(
        touch(alarm, ctx, receipt, {
          处理人: restored === '未指派' ? '' : restored,
          备注: cleaned,
        }),
        ['已解除', '已升级'],
        ['已升级'],
      )
    }
    const restored = patchWhere(rowsOf(ctx.books, 'alarm'), match, patch)
    if (restored.changed) {
      effects.push({
        module: 'alarm',
        apply: (rows: EntryRow[]) => patchWhere(rows, match, patch).rows,
        note: `把 ${restored.changed} 条报警的处理人还原到交接前`,
      })
      detail += `；已把 ${restored.changed} 条报警的处理人还原到交接前`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 交接台账指标：等待确认的交接单与随单转移的报警数量。 */
export function derive(rows: EntryRow[], books: Books, _now: string): Record<string, number> {
  const waiting = rows.filter((row) => row.status === '已交接')
  const carried = rowsOf(books, 'alarm').filter((alarm) => /交接单\s+HAND-/.test(text(alarm, '备注'))).length
  return {
    交接单总数: rows.length,
    已交接交接单: waiting.length,
    已确认交接单: countStatus(rows, '已确认'),
    已撤回交接单: countStatus(rows, '已撤回'),
    随单转移报警: carried,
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
  return findBy(rowsOf(books, MODULE), '交接单号', code)
}
