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
import { defectDraft, findBySource } from './links.ts'

export const MODULE = 'drill'
export const ENTITY = '演练记录'
export const NAME = '应急演练'
export const OPERATION_TERM = '登记演练'
export const FIELDS = ['演练编号', '船舶编号', '演练科目', '演练时间', '参演人数', '评估结论', '备注']
export const REQUIRED_FIELDS = ['演练编号', '船舶编号', '演练科目']
export const STATUS_ORDER = ['待安排', '已演练', '已评估', '已整改']
export const ACTION_RULES: Record<string, string> = { 登记演练: '已演练', 提交评估: '已评估', 登记整改: '已整改' }
export const TERMINAL_STATUSES = ['已整改']
export const ABNORMAL_STATUSES: string[] = []

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const DEVICE_REF = /设备\s*([A-Z]{4}-\d{4})/i
const RECTIFY_WORDS = ['不合格', '整改', '不到位', '缺失']

/** 演练必须挂在已登记船舶上，参演人数要能参与覆盖率计算。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['演练编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('演练编号须为四位字母加四位数字，例如 DRIL-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  if (!isBlank(values['参演人数'])) {
    const people = Number(values['参演人数'])
    if (!Number.isInteger(people) || people <= 0) problems.push('参演人数必须是大于 0 的整数')
  }
  if (!isBlank(values['演练时间']) && !isDate(String(values['演练时间']))) {
    problems.push('演练时间须为可排序的日期或时间戳')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '演练编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`演练编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function needsRectification(row: EntryRow): boolean {
  const conclusion = text(row, '评估结论')
  return RECTIFY_WORDS.some((word) => conclusion.includes(word))
}

export function referencedDevice(row: EntryRow): string {
  const match = text(row, '备注').match(DEVICE_REF)
  return match ? match[1].toUpperCase() : ''
}

export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  if (action === '登记演练') {
    if (row.status !== '待安排') return `演练当前为「${row.status}」，只有待安排的演练可以登记`
    if (!text(row, '演练时间')) return '登记演练前要写明演练时间'
    if (!(numeric(row, '参演人数') > 0)) return '登记演练前要写明参演人数'
    return ''
  }
  if (action === '提交评估') {
    if (row.status !== '已演练') return `演练当前为「${row.status}」，只有已演练的记录可以提交评估`
    if (!text(row, '评估结论')) return '提交评估要写明评估结论'
    if (needsRectification(row)) {
      const device = referencedDevice(row)
      if (!device) return '评估结论要求整改时，备注里要写明「设备 CABI-0001」这类整改对象'
      if (!findBy(rowsOf(ctx.books, 'cabin'), '设备编号', device)) return `备注引用的设备 ${device} 不存在`
    }
    return ''
  }
  if (action === '登记整改') {
    if (row.status !== '已评估') return `演练当前为「${row.status}」，只有已评估的记录可以登记整改`
    if (!needsRectification(row)) return '评估结论没有整改项，不需要登记整改'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '演练编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '提交评估' && needsRectification(row)) {
    const sourceNote = `来源演练 ${code}`
    const existing = findBySource(rowsOf(ctx.books, 'defect'), sourceNote)
    if (existing) {
      detail += `；缺陷 ${text(existing, '缺陷编号')} 已存在，不再重复生成`
    } else {
      const draft = {
        设备编号: referencedDevice(row),
        缺陷描述: `${text(row, '演练科目')}暴露：${text(row, '评估结论')}`,
        严重程度: text(row, '评估结论').includes('不合格') ? '严重' : '一般',
        发现人: ctx.actor,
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

/** 演练台账指标：累计参演人次与待整改数量。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  return {
    演练总数: rows.length,
    已演练演练: countStatus(rows, '已演练'),
    已评估演练: countStatus(rows, '已评估'),
    已整改演练: countStatus(rows, '已整改'),
    累计参演人次: rows.reduce((sum, row) => sum + (numeric(row, '参演人数') || 0), 0),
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
  return findBy(rowsOf(books, MODULE), '演练编号', code)
}
