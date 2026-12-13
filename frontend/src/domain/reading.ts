import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  deviation,
  findBy,
  isBlank,
  numeric,
  parseRange,
  patchWhere,
  receiptNo,
  rowsOf,
  stamp,
  text,
  touch,
  withinRange,
} from './shared.ts'
import { alarmDraft, findBySource } from './links.ts'

export const MODULE = 'reading'
export const ENTITY = '读数'
export const NAME = '读数记录'
export const OPERATION_TERM = '确认读数'
export const FIELDS = ['读数编号', '设备编号', '读数项目', '实测数值', '标准范围', '记录人', '备注']
export const REQUIRED_FIELDS = ['读数编号', '设备编号', '读数项目']
export const STATUS_ORDER = ['待确认', '已确认', '超范围', '已复测']
export const ACTION_RULES: Record<string, string> = { 确认读数: '已确认', 标记超范围: '超范围', 完成复测: '已复测' }
export const TERMINAL_STATUSES = ['已确认', '已复测']
export const ABNORMAL_STATUSES = ['超范围']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/

/** 读数必须挂在未拆解的设备上，且实测数值与标准范围都要能参与判定。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['读数编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('读数编号须为四位字母加四位数字，例如 READ-0001')
  const device = String(values['设备编号'] ?? '').trim().toUpperCase()
  if (books && device) {
    const found = findBy(rowsOf(books, 'cabin'), '设备编号', device)
    if (!found) problems.push(`设备编号 ${device} 没有在机舱设备中找到`)
    else if (found.status === '已拆解') problems.push(`设备 ${device} 已拆解，不能继续记录读数`)
  }
  if (isBlank(values['实测数值'])) problems.push('缺少必填字段：实测数值')
  else if (!Number.isFinite(Number(values['实测数值']))) problems.push('实测数值必须是数字')
  if (isBlank(values['标准范围'])) problems.push('缺少必填字段：标准范围')
  else if (!parseRange(String(values['标准范围']))) {
    problems.push('标准范围须写成 60-90、≥60 或 ≤90 这类可判定的区间')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '读数编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`读数编号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 读数判定：数值是否落在标准范围内，以及偏离幅度对应的报警级别。 */
export function evaluate(row: EntryRow): { value: number; range: ReturnType<typeof parseRange>; inRange: boolean; level: string } {
  const value = numeric(row, '实测数值')
  const range = parseRange(text(row, '标准范围'))
  if (!range || !Number.isFinite(value)) {
    return { value, range, inRange: false, level: '一般' }
  }
  const inRange = withinRange(value, range)
  const gap = deviation(value, range)
  const level = gap >= 0.5 ? '紧急' : gap >= 0.2 ? '重要' : '一般'
  return { value, range, inRange, level }
}

export function canApply(row: EntryRow, action: string, _ctx: ActionContext): string {
  if (action === '确认读数') {
    return row.status === '待确认' ? '' : `读数当前为「${row.status}」，只有待确认的读数可以确认`
  }
  if (action === '标记超范围') {
    if (row.status !== '待确认' && row.status !== '已确认') {
      return `读数当前为「${row.status}」，只有待确认或已确认的读数可以标记超范围`
    }
    return ''
  }
  if (action === '完成复测') {
    if (row.status !== '超范围') return `读数当前为「${row.status}」，只有超范围的读数可以复测`
    const judged = evaluate(row)
    if (!judged.range) return '标准范围无法解析，先修订后再复测'
    if (!judged.inRange) {
      return `复测数值 ${judged.value} 仍不在标准范围 ${text(row, '标准范围')} 内，报警保持未解除`
    }
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '读数编号')
  const sourceNote = `来源读数 ${code}`
  const judged = evaluate(row)
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const effects = []
  let status = ACTION_RULES[action]
  let detail = ''
  if (action === '确认读数') {
    if (!judged.inRange) {
      status = '超范围'
      detail = `${text(row, '读数项目')}实测 ${judged.value} 超出标准范围 ${text(row, '标准范围')}，按超范围落账`
    } else {
      detail = `${text(row, '读数项目')}实测 ${judged.value} 在标准范围 ${text(row, '标准范围')} 内`
    }
  }
  if (action === '标记超范围') {
    detail = `${text(row, '读数项目')}被标记为超范围`
  }
  if (action === '完成复测') {
    detail = `${text(row, '读数项目')}复测 ${judged.value} 回到标准范围 ${text(row, '标准范围')} 内`
  }
  const next = applyFlags(stamp({ ...row, status }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  if (status === '超范围') {
    const already = findBySource(rowsOf(ctx.books, 'alarm'), sourceNote)
    if (already) {
      detail += `；报警 ${text(already, '报警编号')} 已存在，不再重复生成`
    } else {
      const draft = {
        设备编号: text(row, '设备编号'),
        报警类型: `${text(row, '读数项目')}超范围`,
        报警级别: judged.level,
        备注: sourceNote,
      }
      effects.push({
        module: 'alarm',
        apply: (rows: EntryRow[]) =>
          findBySource(rows, sourceNote) ? rows : [...rows, alarmDraft(rows, ctx, draft)],
        note: `生成${draft.报警级别}报警「${draft.报警类型}」`,
      })
      detail += `；已生成${draft.报警级别}报警「${draft.报警类型}」`
    }
  }
  if (action === '完成复测') {
    const match = (alarm: EntryRow) => text(alarm, '备注').includes(sourceNote) && alarm.status !== '已解除'
    const patch = (alarm: EntryRow) =>
      applyFlags(
        touch(alarm, ctx, receipt, {
          status: '已解除',
          处理人: text(row, '记录人') || ctx.actor,
          备注: `${text(alarm, '备注')}；复测 ${code} 已回到标准范围`,
        }),
        ['已解除', '已升级'],
        ['已升级'],
      )
    const resolved = patchWhere(rowsOf(ctx.books, 'alarm'), match, patch)
    if (resolved.changed) {
      effects.push({
        module: 'alarm',
        apply: (rows: EntryRow[]) => patchWhere(rows, match, patch).rows,
        note: `解除 ${resolved.changed} 条来源报警`,
      })
      detail += `，并解除 ${resolved.changed} 条来源报警`
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${status}」`, row: next, effects, detail }
}

/** 读数台账指标：超范围占比与最大偏离幅度。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  const outOfRange = rows.filter((row) => row.status === '超范围')
  const worst = rows.reduce((best, row) => {
    const judged = evaluate(row)
    const gap = judged.range && Number.isFinite(judged.value) ? deviation(judged.value, judged.range) : 0
    return Math.max(best, Number.isFinite(gap) ? gap : 0)
  }, 0)
  return {
    读数总数: rows.length,
    已确认读数: countStatus(rows, '已确认'),
    超范围读数: outOfRange.length,
    超范围占比: rows.length ? Math.round((outOfRange.length / rows.length) * 100) : 0,
    最大偏离幅度: Math.round(worst * 100),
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
  return findBy(rowsOf(books, MODULE), '读数编号', code)
}
