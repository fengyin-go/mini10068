import type { EntryRow } from '../data/types.ts'
import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import {
  applyFlags,
  countStatus,
  findBy,
  isBlank,
  numeric,
  receiptNo,
  rowsOf,
  stamp,
  text,
} from './shared.ts'

export const MODULE = 'report'
export const ENTITY = '报告'
export const NAME = '巡检报告'
export const OPERATION_TERM = '编制报告'
export const FIELDS = ['报告编号', '船舶编号', '报告周期', '缺陷数量', '报警数量', '编制人', '备注']
export const REQUIRED_FIELDS = ['报告编号', '船舶编号', '报告周期']
export const STATUS_ORDER = ['待编制', '已编制', '已送达', '已作废']
export const ACTION_RULES: Record<string, string> = { 编制报告: '已编制', 送达报告: '已送达', 作废报告: '已作废' }
export const TERMINAL_STATUSES = ['已送达', '已作废']
export const ABNORMAL_STATUSES = ['已作废']

const CODE_PATTERN = /^[A-Z]{4}-\d{4}$/
const PERIOD_PATTERN = /^\d{4}-\d{2}$/

/** 报告必须挂在已登记船舶上，周期要写成可聚合的年月。 */
export function validate(values: Record<string, string>, books?: Books, excludeId?: number): string[] {
  const problems: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (isBlank(values[field])) problems.push(`缺少必填字段：${field}`)
  }
  const code = String(values['报告编号'] ?? '').trim().toUpperCase()
  if (code && !CODE_PATTERN.test(code)) problems.push('报告编号须为四位字母加四位数字，例如 REPO-0001')
  const vessel = String(values['船舶编号'] ?? '').trim().toUpperCase()
  if (books && vessel && !findBy(rowsOf(books, 'vessel'), '船舶编号', vessel)) {
    problems.push(`船舶编号 ${vessel} 没有在船舶登记中找到`)
  }
  const period = String(values['报告周期'] ?? '').trim()
  if (period && !PERIOD_PATTERN.test(period)) problems.push('报告周期须写成 2026-12 这样的年月')
  if (isBlank(values['编制人'])) problems.push('缺少必填字段：编制人')
  if (books && code) {
    const clash = rowsOf(books, MODULE).find(
      (row) => text(row, '报告编号').toUpperCase() === code && Number(row.id) !== Number(excludeId),
    )
    if (clash) problems.push(`报告编号 ${code} 已登记在另一条记录上`)
  }
  if (books && vessel && period) {
    const twin = rowsOf(books, MODULE).find(
      (row) =>
        Number(row.id) !== Number(excludeId) &&
        text(row, '船舶编号') === vessel &&
        text(row, '报告周期') === period &&
        row.status !== '已作废',
    )
    if (twin) problems.push(`该船 ${period} 周期已有报告 ${text(twin, '报告编号')}`)
  }
  return problems
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 该船在指定周期内的设备集合。 */
function vesselDevices(books: Books, vesselCode: string): string[] {
  return rowsOf(books, 'cabin')
    .filter((device) => text(device, '所属船舶') === vesselCode)
    .map((device) => text(device, '设备编号'))
}

/** 报告口径：按设备归属与周期前缀聚合缺陷、报警与读数。 */
export function aggregate(books: Books, vesselCode: string, period: string): {
  defects: number
  alarms: number
  readings: number
  outOfRange: number
} {
  const devices = vesselDevices(books, vesselCode)
  const inPeriod = (value: string) => String(value ?? '').trim().startsWith(period)
  const defects = rowsOf(books, 'defect').filter(
    (row) => devices.includes(text(row, '设备编号')) && inPeriod(text(row, '发现时间')),
  )
  const alarms = rowsOf(books, 'alarm').filter(
    (row) => devices.includes(text(row, '设备编号')) && inPeriod(text(row, '发生时间')),
  )
  const readings = rowsOf(books, 'reading').filter((row) => devices.includes(text(row, '设备编号')))
  return {
    defects: defects.length,
    alarms: alarms.length,
    readings: readings.length,
    outOfRange: readings.filter((row) => row.status === '超范围').length,
  }
}

export function canApply(row: EntryRow, action: string, ctx: ActionContext): string {
  const vessel = text(row, '船舶编号')
  const period = text(row, '报告周期')
  if (action === '编制报告') {
    if (row.status !== '待编制') return `报告当前为「${row.status}」，只有待编制的报告可以编制`
    if (!PERIOD_PATTERN.test(period)) return '报告周期须写成 2026-12 这样的年月'
    const twin = rowsOf(ctx.books, MODULE).find(
      (other) =>
        Number(other.id) !== Number(row.id) &&
        text(other, '船舶编号') === vessel &&
        text(other, '报告周期') === period &&
        other.status !== '已作废',
    )
    if (twin) return `该船 ${period} 周期已有报告 ${text(twin, '报告编号')}`
    return ''
  }
  if (action === '送达报告') {
    if (row.status !== '已编制') return `报告当前为「${row.status}」，只有已编制的报告可以送达`
    if (numeric(row, '缺陷数量') < 0 || numeric(row, '报警数量') < 0) return '缺陷数量与报警数量必须先编制成数字'
    return ''
  }
  if (action === '作废报告') {
    if (row.status === '已送达') return '报告已送达，不能再作废'
    if (row.status === '已作废') return '报告已经是作废状态'
    if (!text(row, '备注').trim()) return '作废报告要在备注里写明作废原因'
    return ''
  }
  return `${ENTITY}没有登记「${action}」这个动作`
}

export function applyAction(row: EntryRow, action: string, ctx: ActionContext): ActionOutcome {
  const blocked = canApply(row, action, ctx)
  if (blocked) return { ok: false, message: blocked }
  const code = text(row, '报告编号')
  const vessel = text(row, '船舶编号')
  const period = text(row, '报告周期')
  const target = ACTION_RULES[action]
  const receipt = receiptNo(ctx, MODULE, Number(row.id), action)
  const patch: Record<string, string> = { status: target }
  let detail = `${ENTITY} ${code} 转为「${target}」`
  if (action === '编制报告') {
    const numbers = aggregate(ctx.books, vessel, period)
    patch.缺陷数量 = String(numbers.defects)
    patch.报警数量 = String(numbers.alarms)
    patch.备注 = `${text(row, '备注') ? `${text(row, '备注')}；` : ''}编制于 ${ctx.now.slice(0, 10)}，读数 ${numbers.readings} 条其中超范围 ${numbers.outOfRange} 条`
    detail += `，周期 ${period} 汇总缺陷 ${numbers.defects} 条、报警 ${numbers.alarms} 条、读数 ${numbers.readings} 条`
  }
  if (action === '送达报告') {
    patch.备注 = `${text(row, '备注')}；送达 ${ctx.now.slice(0, 10)} 后不再改写`
    detail += `，送达后口径冻结在缺陷 ${text(row, '缺陷数量')} 条、报警 ${text(row, '报警数量')} 条`
  }
  const next = applyFlags(stamp({ ...row, ...patch }, ctx, receipt), TERMINAL_STATUSES, ABNORMAL_STATUSES)
  return { ok: true, message: `${ENTITY}已${action}，当前状态「${target}」`, row: next, effects: [], detail }
}

/** 报告台账指标：已送达数量与累计汇总的缺陷、报警条数。 */
export function derive(rows: EntryRow[], _books: Books, _now: string): Record<string, number> {
  return {
    报告总数: rows.length,
    已编制报告: countStatus(rows, '已编制'),
    已送达报告: countStatus(rows, '已送达'),
    已作废报告: countStatus(rows, '已作废'),
    累计缺陷条数: rows.reduce((sum, row) => sum + (numeric(row, '缺陷数量') || 0), 0),
    累计报警条数: rows.reduce((sum, row) => sum + (numeric(row, '报警数量') || 0), 0),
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
  return findBy(rowsOf(books, MODULE), '报告编号', code)
}
