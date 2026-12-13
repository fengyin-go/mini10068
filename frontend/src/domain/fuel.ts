import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  findBy,
  isBlank,
  isDate,
  numeric,
  receiptNo,
  rowsOf,
  stamp,
  text,
} from './shared.ts'
import { findBySource, watchDraft } from './links.ts'

export const MODULE = 'fuel'
export const ENTITY = '加油单'
export const NAME = '加油记录'
export const OPERATION_TERM = '开始加油'
export const FIELDS = ['加油单号', '船舶编号', '油品名称', '加油数量', '加油时间', '操作人', '备注']
export const REQUIRED_FIELDS = ['加油单号', '船舶编号', '油品名称']
export const STATUS_ORDER = ['待加油', '加油中', '已完成', '已异常']
export const ACTION_RULES: Record<string, string> = { 开始加油: '加油中', 完成加油: '已完成', 标记异常: '已异常' }
export const TERMINAL_STATUSES = ['已完成', '已异常']
export const ABNORMAL_STATUSES = ['已异常']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 加油单必须挂在已登记船舶上，加油数量要能参与舱容核对。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['加油单号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('加油单号须为四位字母加四位数字，例如 FUEL-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  if (isBlank(values['加油数量'])) problems.push('缺少必填字段：加油数量')
  else if (!Number.isFinite(Number(values['加油数量'])) || Number(values['加油数量']) <= 0) {
    problems.push('加油数量必须是大于 0 的吨数')
  }
  if (!isBlank(values['加油时间']) && !isDate(String(values['加油时间']))) {
    problems.push('加油时间须为可排序的日期或时间戳')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '加油单号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`加油单号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 同一艘船同一时刻只允许一张加油单在作业。 */
export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const vessel = text(row, '船舶编号')
  if (action === '开始加油') {
    if (row.status !== '待加油') return `加油单当前为「${row.status}」，只有待加油的加油单可以开工`
    const twin = rowsOf(ctx.books, MODULE).find(
      (other) => Number(other.id) !== Number(row.id) && text(other, '船舶编号') === vessel && other.status === '加油中',
    )
    if (twin) return `该船已有加油单 ${text(twin, '加油单号')} 正在作业`
    return ''
  }
  if (action === '完成加油') {
    if (row.status !== '加油中') return `加油单当前为「${row.status}」，只有加油中的加油单可以完成`
    if (!(numeric(row, '加油数量') > 0)) return '加油数量必须大于 0 才能完成'
    return ''
  }
  if (action === '标记异常') {
    if (row.status === '已异常') return '加油单已经是异常状态'
    if (!text(row, '备注').trim()) return '标记异常要在备注里写明异常原因'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '加油单号')
  const vessel = text(row, '船舶编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '标记异常') {
    const sourceNote = `来源加油 ${code}`
    const existing = findBySource(rowsOf(ctx.books, 'watch'), sourceNote)
    if (existing) {
      detail += `；值班日志 ${text(existing, '日志编号')} 已存在，不再重复生成`
    } else {
      const draft = {
        船舶编号: vessel,
        值班时段: '待补录',
        值班人: text(row, '操作人') || ctx.actor,
        当班事项: `${text(row, '油品名称')}加油异常`,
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

/** 加油台账指标：累计加油量与异常单数量。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  const done = rows.filter((row) => row.status === '已完成')
  return {
    加油单总数: rows.length,
    加油中加油单: countStatus(rows, '加油中'),
    已完成加油单: done.length,
    已异常加油单: countStatus(rows, '已异常'),
    累计加油吨数: Math.round(done.reduce((sum, row) => sum + (numeric(row, '加油数量') || 0), 0) * 100) / 100,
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
  return findBy(rowsOf(books, MODULE), '加油单号', code)
}
