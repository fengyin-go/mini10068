import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  findBy,
  isBlank,
  isDate,
  numeric,
  patchWhere,
  receiptNo,
  rowsOf,
  stamp,
  text,
  touch,
} from './shared.ts'

export const MODULE = 'work'
export const ENTITY = '修理单'
export const NAME = '修理申请'
export const OPERATION_TERM = '开始修理'
export const FIELDS = ['修理单号', '缺陷编号', '修理内容', '申请时间', '承修人', '完工结论', '备注']
export const REQUIRED_FIELDS = ['修理单号', '缺陷编号', '修理内容']
export const STATUS_ORDER = ['待派工', '修理中', '已完工', '已转出']
export const ACTION_RULES: Record<string, string> = { 开始修理: '修理中', 确认完工: '已完工', 转出修理: '已转出' }
export const TERMINAL_STATUSES = ['已完工', '已转出']
export const ABNORMAL_STATUSES = ['已转出']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const SPARE_REF = /备件\s*([A-Z]{4}-\d{4})/i

/** 修理单必须挂在已登记缺陷上，申请时间要能参与工期核对。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['修理单号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('修理单号须为四位字母加四位数字，例如 WORK-0001')
  const defect = String(values['缺陷编号'] ?? '').trim().toUpperCase()
  if (books && defect && !findBy(rowsOf(books, 'defect'), '缺陷编号', defect)) {
    problems.push(`缺陷编号 ${defect} 没有在缺陷记录中找到`)
  }
  if (!isBlank(values['申请时间']) && !isDate(String(values['申请时间']))) {
    problems.push('申请时间须为可排序的日期或时间戳')
  }
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '修理单号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`修理单号 ${code} 已登记在另一条记录上`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 备注里引用的备件：完工时按它在库数量扣减。 */
export function referencedSpare(row: EntryRow): string {
  const match = text(row, '备注').match(SPARE_REF)
  return match ? match[1].toUpperCase() : ''
}

export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const defectCode = text(row, '缺陷编号')
  const defect = findBy(rowsOf(ctx.books, 'defect'), '缺陷编号', defectCode)
  if (action === '开始修理') {
    if (row.status !== '待派工') return `修理单当前为「${row.status}」，只有待派工的修理单可以开工`
    if (!text(row, '承修人')) return '开工前要写明承修人'
    if (!defect) return `缺陷编号 ${defectCode} 不存在`
    const device = findBy(rowsOf(ctx.books, 'cabin'), '设备编号', text(defect, '设备编号'))
    if (device && device.status === '已拆解') return `设备 ${text(device, '设备编号')} 已拆解，不能开工`
    return ''
  }
  if (action === '确认完工') {
    if (row.status !== '修理中') return `修理单当前为「${row.status}」，只有修理中的修理单可以完工`
    if (!text(row, '完工结论')) return '确认完工前要写明完工结论'
    const spare = referencedSpare(row)
    if (spare) {
      const item = findBy(rowsOf(ctx.books, 'spares'), '备件编号', spare)
      if (!item) return `备注引用的备件 ${spare} 不存在`
      if (numeric(item, '在库数量') < 1) return `备件 ${spare} 在库数量不足，完工前要先补货`
    }
    return ''
  }
  if (action === '转出修理') {
    if (row.status !== '待派工' && row.status !== '修理中') {
      return `修理单当前为「${row.status}」，只有待派工或修理中的修理单可以转出`
    }
    if (!text(row, '备注').trim()) return '转出修理要在备注里写明转出原因'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '修理单号')
  const defectCode = text(row, '缺陷编号')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const next = applyFlags(stamp({ ...row, status: target }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  const effects = []
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '确认完工') {
    const defectMatch = (defect: EntryRow) => text(defect, '缺陷编号') === defectCode && defect.status !== '已关闭'
    const defectPatch = (defect: EntryRow) =>
      applyFlags(touch(defect, ctx, receipt, { status: '已修理' }), ['已关闭'], [])
    const repaired = patchWhere(rowsOf(ctx.books, 'defect'), defectMatch, defectPatch)
    if (repaired.changed) {
      effects.push({
        module: 'defect',
        apply: (rows: EntryRow[]) => patchWhere(rows, defectMatch, defectPatch).rows,
        note: `把缺陷 ${defectCode} 记为已修理`,
      })
      detail += `；缺陷 ${defectCode} 记为已修理`
    }
    const spare = referencedSpare(row)
    if (spare) {
      const spareMatch = (item: EntryRow) => text(item, '备件编号') === spare
      const sparePatch = (item: EntryRow) => {
        const left = Math.max(0, (numeric(item, '在库数量') || 0) - 1)
        const status = left === 0 ? '缺件' : left < (numeric(item, '最低数量') || 0) ? '偏低' : '充足'
        return applyFlags(touch(item, ctx, receipt, { 在库数量: String(left), status }), ['已申领'], ['缺件'])
      }
      const consumed = patchWhere(rowsOf(ctx.books, 'spares'), spareMatch, sparePatch)
      if (consumed.changed) {
        effects.push({
          module: 'spares',
          apply: (rows: EntryRow[]) => patchWhere(rows, spareMatch, sparePatch).rows,
          note: `扣减备件 ${spare} 一件并重算在库状态`,
        })
        detail += `；已扣减备件 ${spare} 一件`
      }
    }
  }
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects, detail }
}

/** 修理台账指标：在修数量与已转出数量。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  return {
    修理单总数: rows.length,
    修理中修理单: countStatus(rows, '修理中'),
    已完工修理单: countStatus(rows, '已完工'),
    已转出修理单: countStatus(rows, '已转出'),
    待派工修理单: countStatus(rows, '待派工'),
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
  return findBy(rowsOf(books, MODULE), '修理单号', code)
}
