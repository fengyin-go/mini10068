import type { EntryRow } from '@/data/types'

export const MODULE = 'logbook'
export const ENTITY = '航海日志'
export const NAME = '航海日志'
export const OPERATION_TERM = "提交日志"
export const FIELDS = ["日志编号", "船舶编号", "航次编号", "记录时间", "航位描述", "记录人", "备注"]
export const REQUIRED_FIELDS = ["日志编号", "船舶编号", "航次编号"]
export const STATUS_ORDER = ["待提交", "已提交", "已审阅", "已退回"]
export const ACTION_RULES: Record<string, string> = {"提交日志": "已提交", "审阅日志": "已审阅", "退回日志": "已退回"}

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
