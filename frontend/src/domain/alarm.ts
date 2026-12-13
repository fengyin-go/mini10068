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

export const MODULE = 'alarm'
export const ENTITY = '报警'
export const NAME = '报警记录'
export const OPERATION_TERM = '接手处理'
export const FIELDS = ['报警编号', '设备编号', '报警类型', '报警级别', '发生时间', '处理人', '备注']
export const REQUIRED_FIELDS = ['报警编号', '设备编号', '报警类型']
export const STATUS_ORDER = ['待处理', '处理中', '已解除', '已升级']
export const ACTION_RULES: Record<string, string> = { 接手处理: '处理中', 解除报警: '已解除', 升级报警: '已升级' }
export const TERMINAL_STATUSES = ['已解除', '已升级']
export const ABNORMAL_STATUSES = ['已升级']
export const LEVELS = ['一般', '重要', '紧急']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const SEVERITY_BY_LEVEL: Record<string, string> = { 一般: '一般', 重要: '严重', 紧急: '紧急' }

/** 报警必须挂在真实设备上，级别只能是三档之一，发生时间要能参与交接排序。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['报警编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('报警编号须为四位字母加四位数字，例如 ALAR-0001')
  const device = String(values['设备编号'] ?? '').trim().toUpperCase()
  if (books && device && !findBy(rowsOf(books, 'cabin'), '设备编号', device)) {
    problems.push(`设备编号 ${device} 没有在机舱设备中找到`)
  }
  if (!isBlank(values['报警级别']) && !LEVELS.includes(String(values['报警级别']).trim())) {
    problems.push(`报警级别只能是 ${LEVELS.join('、')}`)
  }
  if (!isBlank(values['发生时间']) && !isDate(String(values['发生时间']))) {
    problems.push('发生时间须为 2026-12-12 或 2026-12-12T10:20:00.000Z 这类可排序的日期')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '报警编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`报警编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 同一台设备同一时刻只允许一位处理人；紧急报警解除必须留下结论。 */
export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const device = text(row, '设备编号')
  if (action === '接手处理') {
    if (row.status !== '待处理') return `报警当前为「${row.status}」，只有待处理的报警可以接手`
    if (!ctx.actor.trim()) return '接手处理需要先确定当班处理人'
    const rival = rowsOf(ctx.books, MODULE).find(
      (other) =>
        Number(other.id) !== Number(row.id) &&
        text(other, '设备编号') === device &&
        other.status === '处理中' &&
        text(other, '处理人') &&
        text(other, '处理人') !== ctx.actor.trim(),
    )
    if (rival) {
      return `该设备已有报警 ${text(rival, '报警编号')} 由 ${text(rival, '处理人')} 处理中，不能同时接手`
    }
    return ''
  }
  if (action === '解除报警') {
    if (row.status !== '处理中') return `报警当前为「${row.status}」，只有处理中的报警可以解除`
    if (text(row, '报警级别') === '紧急' && !text(row, '备注').includes('结论')) {
      return '紧急报警解除前要在备注里写明「结论:…」'
    }
    return ''
  }
  if (action === '升级报警') {
    if (row.status !== '待处理' && row.status !== '处理中') {
      return `报警当前为「${row.status}」，只有待处理或处理中的报警可以升级`
    }
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '报警编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const patch: Record<string, string> = { status: target }
  if (action === '接手处理') patch.处理人 = ctx.actor.trim()
  const next = applyFlags(stamp({ ...row, ...patch }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '接手处理') detail += `，处理人记为 ${ctx.actor.trim()}`
  if (action === '升级报警') {
    const sourceNote = `来源报警 ${code}`
    const existing = findBySource(rowsOf(ctx.books, 'defect'), sourceNote)
    if (existing) {
      detail += `；缺陷 ${text(existing, '缺陷编号')} 已存在，不再重复生成`
    } else {
      const draft = {
        设备编号: text(row, '设备编号'),
        缺陷描述: `${text(row, '报警类型')}未在班内解除`,
        严重程度: SEVERITY_BY_LEVEL[text(row, '报警级别')] ?? '一般',
        发现人: text(row, '处理人') || ctx.actor,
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

/** 报警台账指标：未解除数量、紧急未解除数量与最长未处理时长。 */
export function derive(rows: EntryRow[], _books: Books, now: string): Record<string, number> {
  const open = rows.filter((row) => row.status === '待处理' || row.status === '处理中')
  const urgent = open.filter((row) => text(row, '报警级别') === '紧急')
  const oldest = open.reduce((best, row) => {
    const hours = (Date.parse(now) - Date.parse(text(row, '发生时间'))) / 3600000
    return Number.isFinite(hours) ? Math.max(best, hours) : best
  }, 0)
  return {
    报警总数: rows.length,
    处理中报警: countStatus(rows, '处理中'),
    已解除报警: countStatus(rows, '已解除'),
    未解除报警: open.length,
    紧急未解除: urgent.length,
    最长未处理小时: Math.round(oldest),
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
  return findBy(rowsOf(books, MODULE), '报警编号', code)
}
