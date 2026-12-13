import type { EntryRow } from '@/data/types'

export const MODULE = 'work'
export const ENTITY = '修理单'
export const NAME = '修理申请'
export const OPERATION_TERM = "开始修理"
export const FIELDS = ["修理单号", "缺陷编号", "修理内容", "申请时间", "承修人", "完工结论", "备注"]
export const REQUIRED_FIELDS = ["修理单号", "缺陷编号", "修理内容"]
export const STATUS_ORDER = ["待派工", "修理中", "已完工", "已转出"]
export const ACTION_RULES: Record<string, string> = {"开始修理": "修理中", "确认完工": "已完工", "转出修理": "已转出"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
