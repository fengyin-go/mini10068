import type { EntryRow } from '../data/types.ts'
import type { ActionContext, Books } from './shared.ts'
import { blankRow, nextId, rowsOf, text } from './shared.ts'

/**
 * 跨模块写入的统一构造器。
 *
 * 一个模块的动作要往另一个模块落新行时，只通过这里生成草稿行，
 * 免得各领域文件互相 import 形成环；备注里的「来源…」同时是幂等键，
 * 同一个来源重复触发时不会落第二行。
 */

const FLAGS: Record<string, { terminal: string[]; abnormal: string[] }> = {
  alarm: { terminal: ['已解除', '已升级'], abnormal: ['已升级'] },
  defect: { terminal: ['已关闭'], abnormal: [] },
  work: { terminal: ['已完工', '已转出'], abnormal: ['已转出'] },
  watch: { terminal: ['已审阅'], abnormal: ['已退回'] },
  handover: { terminal: ['已确认', '已撤回'], abnormal: ['已撤回'] },
}

/** 按现有表生成下一个业务编号，跳过已被占用的编号。 */
export function nextCode(rows: EntryRow[], field: string, prefix: string): string {
  const used = new Set(rows.map((row) => text(row, field).toUpperCase()))
  let serial = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  let code = `${prefix}-${String(serial).padStart(4, '0')}`
  while (used.has(code)) {
    serial += 1
    code = `${prefix}-${String(serial).padStart(4, '0')}`
  }
  return code
}

/** 按备注里的来源标记找已存在的下游行，作为跨模块幂等键。 */
export function findBySource(rows: EntryRow[], sourceNote: string): EntryRow | undefined {
  return rows.find((row) => text(row, '备注').includes(sourceNote))
}

export function sourceExists(books: Books, module: string, sourceNote: string): boolean {
  return Boolean(findBySource(rowsOf(books, module), sourceNote))
}

function flagged(module: string, row: EntryRow): EntryRow {
  const flags = FLAGS[module]
  return { ...row, pending: !flags.terminal.includes(row.status), abnormal: flags.abnormal.includes(row.status) }
}

export function alarmDraft(
  rows: EntryRow[],
  ctx: ActionContext,
  input: { 设备编号: string; 报警类型: string; 报警级别: string; 处理人?: string; 备注: string },
): EntryRow {
  return flagged(
    'alarm',
    blankRow('alarm', nextId(rows), '待处理', {
      报警编号: nextCode(rows, '报警编号', 'ALAR'),
      设备编号: input.设备编号,
      报警类型: input.报警类型,
      报警级别: input.报警级别,
      发生时间: ctx.now,
      处理人: input.处理人 ?? '',
      备注: input.备注,
    }),
  )
}

export function defectDraft(
  rows: EntryRow[],
  ctx: ActionContext,
  input: { 设备编号: string; 缺陷描述: string; 严重程度: string; 发现人: string; 备注: string },
): EntryRow {
  return flagged(
    'defect',
    blankRow('defect', nextId(rows), '待评估', {
      缺陷编号: nextCode(rows, '缺陷编号', 'DEFE'),
      设备编号: input.设备编号,
      缺陷描述: input.缺陷描述,
      严重程度: input.严重程度,
      发现时间: ctx.now,
      发现人: input.发现人,
      备注: input.备注,
    }),
  )
}

export function workDraft(
  rows: EntryRow[],
  ctx: ActionContext,
  input: { 缺陷编号: string; 修理内容: string; 承修人: string; 备注: string },
): EntryRow {
  return flagged(
    'work',
    blankRow('work', nextId(rows), '待派工', {
      修理单号: nextCode(rows, '修理单号', 'WORK'),
      缺陷编号: input.缺陷编号,
      修理内容: input.修理内容,
      申请时间: ctx.now,
      承修人: input.承修人,
      完工结论: '',
      备注: input.备注,
    }),
  )
}

export function watchDraft(
  rows: EntryRow[],
  ctx: ActionContext,
  input: { 船舶编号: string; 值班时段: string; 值班人: string; 当班事项: string; 异常摘要: string; 备注: string },
): EntryRow {
  return flagged(
    'watch',
    blankRow('watch', nextId(rows), '待提交', {
      日志编号: nextCode(rows, '日志编号', 'WATC'),
      船舶编号: input.船舶编号,
      值班时段: input.值班时段,
      值班人: input.值班人,
      当班事项: input.当班事项,
      异常摘要: input.异常摘要,
      备注: input.备注,
    }),
  )
}

export function handoverDraft(
  rows: EntryRow[],
  ctx: ActionContext,
  input: { 船舶编号: string; 班次名称: string; 交班人: string; 接班人: string; 遗留事项: string; 备注: string },
): EntryRow {
  return flagged(
    'handover',
    blankRow('handover', nextId(rows), '待交接', {
      交接单号: nextCode(rows, '交接单号', 'HAND'),
      船舶编号: input.船舶编号,
      班次名称: input.班次名称,
      交班人: input.交班人,
      接班人: input.接班人,
      遗留事项: input.遗留事项,
      备注: input.备注,
    }),
  )
}
