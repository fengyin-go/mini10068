import type { EntryRow } from '@/data/types'

export const MODULE = 'report'
export const ENTITY = '报告'
export const NAME = '巡检报告'
export const OPERATION_TERM = "编制报告"
export const FIELDS = ["报告编号", "船舶编号", "报告周期", "缺陷数量", "报警数量", "编制人", "备注"]
export const REQUIRED_FIELDS = ["报告编号", "船舶编号", "报告周期"]
export const STATUS_ORDER = ["待编制", "已编制", "已送达", "已作废"]
export const ACTION_RULES: Record<string, string> = {"编制报告": "已编制", "送达报告": "已送达", "作废报告": "已作废"}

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
