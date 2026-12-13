import type { EntryRow } from '@/data/types'

export const MODULE = 'handover'
export const ENTITY = '交接单'
export const NAME = '交接班'
export const OPERATION_TERM = "发起交接"
export const FIELDS = ["交接单号", "船舶编号", "班次名称", "交班人", "接班人", "遗留事项", "备注"]
export const REQUIRED_FIELDS = ["交接单号", "船舶编号", "班次名称"]
export const STATUS_ORDER = ["待交接", "已交接", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"发起交接": "已交接", "确认接班": "已确认", "撤回交接": "已撤回"}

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
