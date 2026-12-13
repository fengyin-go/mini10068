import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  daysBetween,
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

export const MODULE = 'vessel'
export const ENTITY = '船舶'
export const NAME = '船舶登记'
export const OPERATION_TERM = '启用船舶'
export const FIELDS = ['船舶编号', '船名', '船籍港', '总吨位', '投运年份', '船东联系人', '备注']
export const REQUIRED_FIELDS = ['船舶编号', '船名', '船籍港']
export const STATUS_ORDER = ['待启用', '在航', '在港', '已停航']
export const ACTION_RULES: Record<string, string> = { 启用船舶: '在航', 登记在港: '在港', 停航船舶: '已停航' }
export const TERMINAL_STATUSES = ['已停航']
export const ABNORMAL_STATUSES = ['已停航']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 登记与修订共用的字段校验：编号格式、吨位与年份口径，以及同表编号唯一。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) {
    problems.push('船舶编号须为四位字母加四位数字，例如 VESS-0001')
  }
  if (!isBlank(values['总吨位'])) {
    const tonnage = Number(values['总吨位'])
    if (!Number.isFinite(tonnage) || tonnage <= 0) problems.push('总吨位必须是大于 0 的数字')
  }
  if (!isBlank(values['投运年份'])) {
    const year = Number(values['投运年份'])
    if (!Number.isInteger(year) || year < 1900 || year > 2100) problems.push('投运年份必须是四位年份')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '船舶编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`船舶编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 状态机与跨模块前置：证书过期不能启用，交接未确认不能停航。 */
export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const code = text(row, '船舶编号')
  if (action === '启用船舶') {
    if (row.status !== '待启用') return `船舶当前为「${row.status}」，只有待启用的船舶可以启用`
    const expired = rowsOf(ctx.books, 'cert').filter(
      (cert) => text(cert, '船舶编号') === code && cert.status === '已过期',
    )
    if (expired.length) {
      return `仍有 ${expired.length} 张已过期证书（${expired.map((cert) => text(cert, '证书编号')).join('、')}），换证后才能启用`
    }
    return ''
  }
  if (action === '登记在港') {
    return row.status === '在航' ? '' : `船舶当前为「${row.status}」，只有航行中的船舶可以登记在港`
  }
  if (action === '停航船舶') {
    if (row.status !== '在航' && row.status !== '在港') {
      return `船舶当前为「${row.status}」，在航或在港的船舶才能停航`
    }
    const open = rowsOf(ctx.books, 'handover').filter(
      (sheet) => text(sheet, '船舶编号') === code && sheet.status !== '已确认' && sheet.status !== '已撤回',
    )
    if (open.length) {
      return `还有 ${open.length} 张交接单未确认（${open.map((sheet) => text(sheet, '交接单号')).join('、')}），交接完成后才能停航`
    }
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
  let detail = `${ENTITY}「${text(row, '船名')}」转为「${target}」`
  if (action === '停航船舶') {
    const code = text(row, '船舶编号')
    const match = (route: EntryRow) => text(route, '所属船舶') === code && route.status === '已启用'
    const patch = (route: EntryRow) =>
      applyFlags(touch(route, ctx, receipt, { status: '已停用' }), ['已替代'], ['已停用', '已替代'])
    const stopped = patchWhere(rowsOf(ctx.books, 'route'), match, patch)
    if (stopped.changed) {
      effects.push({
        module: 'route',
        apply: (rows: EntryRow[]) => patchWhere(rows, match, patch).rows,
        note: `停用该船 ${stopped.changed} 条已启用路线`,
      })
      detail += `，并停用 ${stopped.changed} 条已启用路线`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 船舶台账上的派生指标：在航/在港数量与最近一张证书的剩余天数。 */
export function derive(rows: EntryRow[], books: Books, now: string): Record<string, number> {
  const certs = rowsOf(books, 'cert')
  const reference = now.slice(0, 10)
  const nearest = rows.reduce((best, vessel) => {
    const days = certs
      .filter((cert) => text(cert, '船舶编号') === text(vessel, '船舶编号'))
      .map((cert) => daysBetween(reference, text(cert, '有效期至')))
      .filter((value) => Number.isFinite(value))
      .reduce((min, value) => Math.min(min, value), Number.POSITIVE_INFINITY)
    return Number.isFinite(days) ? Math.min(best, days) : best
  }, Number.POSITIVE_INFINITY)
  return {
    船舶总数: rows.length,
    在航船舶: countStatus(rows, '在航'),
    在港船舶: countStatus(rows, '在港'),
    最近证书剩余天数: Number.isFinite(nearest) ? nearest : -1,
    平均总吨位: rows.length
      ? Math.round(rows.reduce((sum, vessel) => sum + (numeric(vessel, '总吨位') || 0), 0) / rows.length)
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
  return findBy(rowsOf(books, MODULE), '船舶编号', code)
}
