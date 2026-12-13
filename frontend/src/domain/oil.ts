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
import { defectDraft, findBySource } from './links.ts'

export const MODULE = 'oil'
export const ENTITY = '油样'
export const NAME = '油液取样'
export const OPERATION_TERM = '送检油样'
export const FIELDS = ['油样编号', '设备编号', '油品名称', '取样时间', '化验结论', '取样人', '备注']
export const REQUIRED_FIELDS = ['油样编号', '设备编号', '油品名称']
export const STATUS_ORDER = ['待送检', '检测中', '已出结论', '已复检']
export const ACTION_RULES: Record<string, string> = { 送检油样: '检测中', 登记结论: '已出结论', 发起复检: '已复检' }
export const TERMINAL_STATUSES = ['已复检']
export const ABNORMAL_STATUSES = ['已复检']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const ABNORMAL_WORDS = ['超标', '异常', '不合格', '乳化', '金属颗粒']

/** 油样必须挂在真实设备上，取样时间要能参与送检时效核对。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['油样编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('油样编号须为四位字母加四位数字，例如 OILS-0001')
  const device = String(values['设备编号'] ?? '').trim().toUpperCase()
  if (books && device && !findBy(rowsOf(books, 'cabin'), '设备编号', device)) {
    problems.push(`设备编号 ${device} 没有在机舱设备中找到`)
  }
  if (!isBlank(values['取样时间']) && !isDate(String(values['取样时间']))) {
    problems.push('取样时间须为可排序的日期或时间戳')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '油样编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`油样编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function isAbnormalConclusion(row: EntryRow): boolean {
  const conclusion = text(row, '化验结论')
  return ABNORMAL_WORDS.some((word) => conclusion.includes(word))
}

export function canApply(row: EntryRow, action: string, _ctx: ActionContext): string {
  if (action === '送检油样') {
    if (row.status !== '待送检') return `油样当前为「${row.status}」，只有待送检的油样可以送检`
    if (!text(row, '取样时间')) return '送检前要登记取样时间'
    return ''
  }
  if (action === '登记结论') {
    if (row.status !== '检测中') return `油样当前为「${row.status}」，只有检测中的油样可以登记结论`
    if (!text(row, '化验结论')) return '登记结论要写明化验结论'
    return ''
  }
  if (action === '发起复检') {
    if (row.status !== '已出结论') return `油样当前为「${row.status}」，只有已出结论的油样可以复检`
    if (!isAbnormalConclusion(row)) return '化验结论没有异常项，不需要复检'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '油样编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '登记结论' && isAbnormalConclusion(row)) {
    const sourceNote = `来源油样 ${code}`
    const existing = findBySource(rowsOf(ctx.books, 'defect'), sourceNote)
    if (existing) {
      detail += `；缺陷 ${text(existing, '缺陷编号')} 已存在，不再重复生成`
    } else {
      const draft = {
        设备编号: text(row, '设备编号'),
        缺陷描述: `${text(row, '油品名称')}化验${text(row, '化验结论')}`,
        严重程度: text(row, '化验结论').includes('金属颗粒') ? '严重' : '一般',
        发现人: text(row, '取样人') || ctx.actor,
        备注: sourceNote,
      }
      effects.push({
        module: 'defect',
        apply: (rows: EntryRow[]) =>
          findBySource(rows, sourceNote) ? rows : [...rows, defectDraft(rows, ctx, draft)],
        note: `生成${draft.严重程度}缺陷「${draft.缺陷描述}」`,
      })
      detail += `；已生成${draft.严重程度}缺陷「${draft.缺陷描述}」`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 油样台账指标：待出结论数量与异常结论占比。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  const abnormal = rows.filter((row) => isAbnormalConclusion(row))
  return {
    油样总数: rows.length,
    检测中油样: countStatus(rows, '检测中'),
    已出结论油样: countStatus(rows, '已出结论'),
    异常结论油样: abnormal.length,
    异常结论占比: rows.length ? Math.round((abnormal.length / rows.length) * 100) : 0,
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
  return findBy(rowsOf(books, MODULE), '油样编号', code)
}
