import type { EntryRow } from '@/data/types'

export const MODULE = 'dock'
export const ENTITY = '坞修单'
export const NAME = '坞修记录'
export const OPERATION_TERM = "开始坞修"
export const FIELDS = ["坞修单号", "船舶编号", "坞修项目", "计划工期", "承修单位", "验收结论", "备注"]
export const REQUIRED_FIELDS = ["坞修单号", "船舶编号", "坞修项目"]
export const STATUS_ORDER = ["待安排", "坞修中", "已完工", "已验收"]
export const ACTION_RULES: Record<string, string> = {"开始坞修": "坞修中", "登记完工": "已完工", "验收坞修": "已验收"}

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
