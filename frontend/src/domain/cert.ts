import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  addDays,
  applyFlags,
  countStatus,
  daysBetween,
  findBy,
  isBlank,
  isDate,
  receiptNo,
  rowsOf,
  stamp,
  text,
} from './shared.ts'

export const MODULE = 'cert'
export const ENTITY = '证书'
export const NAME = '证书到期'
export const OPERATION_TERM = '标记临期'
export const FIELDS = ['证书编号', '船舶编号', '证书名称', '签发机构', '有效期至', '维护人', '备注']
export const REQUIRED_FIELDS = ['证书编号', '船舶编号', '证书名称']
export const STATUS_ORDER = ['有效', '临期', '已过期', '已换证']
export const ACTION_RULES: Record<string, string> = { 标记临期: '临期', 标记过期: '已过期', 登记换证: '已换证' }
export const TERMINAL_STATUSES = ['已换证']
export const ABNORMAL_STATUSES = ['已过期']

/** 临期窗口：距离到期不足这么多天就必须进入换证流程。 */
export const NEAR_EXPIRY_DAYS = 90
/** 换证后新证的有效年限。 */
export const RENEWAL_YEARS = 1

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 证书必须挂在已登记船舶上，有效期要能参与到期计算。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['证书编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('证书编号须为四位字母加四位数字，例如 CERT-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  if (isBlank(values['有效期至'])) problems.push('缺少必填字段：有效期至')
  else if (!isDate(String(values['有效期至']))) problems.push('有效期至须写成 2027-06-30 这样的日期')
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '证书编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`证书编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 距离到期还有多少天；日期不可解析时返回 NaN。 */
export function remainingDays(row: EntryRow, now: string): number {
  return daysBetween(now.slice(0, 10), text(row, '有效期至'))
}

export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const days = remainingDays(row, ctx.now)
  if (action === '标记临期') {
    if (row.status !== '有效') return `证书当前为「${row.status}」，只有有效的证书可以标记临期`
    if (!Number.isFinite(days)) return '有效期至无法解析，先修订后再标记'
    if (days < 0) return `证书已过期 ${Math.abs(days)} 天，应直接标记过期`
    if (days > NEAR_EXPIRY_DAYS) return `距离到期还有 ${days} 天，未进入 ${NEAR_EXPIRY_DAYS} 天临期窗口`
    return ''
  }
  if (action === '标记过期') {
    if (row.status !== '有效' && row.status !== '临期') {
      return `证书当前为「${row.status}」，只有有效或临期的证书可以标记过期`
    }
    if (!Number.isFinite(days)) return '有效期至无法解析，先修订后再标记'
    if (days >= 0) return `距离到期还有 ${days} 天，尚未过期`
    return ''
  }
  if (action === '登记换证') {
    if (row.status !== '临期' && row.status !== '已过期') {
      return `证书当前为「${row.status}」，只有临期或已过期的证书可以换证`
    }
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '证书编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const patch: Record<string, string> = { status: target }
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '登记换证') {
    const previous = text(row, '有效期至')
    const renewed = addDays(ctx.now.slice(0, 10), 365 * RENEWAL_YEARS)
    patch.有效期至 = renewed
    patch.备注 = `${text(row, '备注') ? `${text(row, '备注')}；` : ''}换证前有效期 ${previous}`
    detail += `，新证有效期至 ${renewed}，旧证有效期 ${previous} 留在备注`
  }
  const next = applyFlags(stamp({ ...row, ...patch }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects: [], detail }
}

/** 证书台账指标：临期与过期数量，以及最近一张证书的剩余天数。 */
export function derive(rows: EntryRow[], _books: Books, now: string): Record<string, number> {
  const days = rows.map((row) => remainingDays(row, now)).filter((value) => Number.isFinite(value))
  return {
    证书总数: rows.length,
    临期证书: countStatus(rows, '临期'),
    已过期证书: countStatus(rows, '已过期'),
    已换证证书: countStatus(rows, '已换证'),
    最近到期天数: days.length ? Math.min(...days) : -1,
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
  return findBy(rowsOf(books, MODULE), '证书编号', code)
}
