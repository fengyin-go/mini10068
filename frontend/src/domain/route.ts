import type { EntryRow } from '@/data/types'

export const MODULE = 'route'
export const ENTITY = '路线'
export const NAME = '巡检路线'
export const OPERATION_TERM = "启用路线"
export const FIELDS = ["路线编号", "路线名称", "所属船舶", "巡检点数", "预计时长", "维护人", "备注"]
export const REQUIRED_FIELDS = ["路线编号", "路线名称", "所属船舶"]
export const STATUS_ORDER = ["待启用", "已启用", "已停用", "已替代"]
export const ACTION_RULES: Record<string, string> = {"启用路线": "已启用", "停用路线": "已停用", "替代路线": "已替代"}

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
