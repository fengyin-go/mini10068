import type { EntryRow } from '@/data/types'

export const MODULE = 'fuel'
export const ENTITY = '加油单'
export const NAME = '加油记录'
export const OPERATION_TERM = "开始加油"
export const FIELDS = ["加油单号", "船舶编号", "油品名称", "加油数量", "加油时间", "操作人", "备注"]
export const REQUIRED_FIELDS = ["加油单号", "船舶编号", "油品名称"]
export const STATUS_ORDER = ["待加油", "加油中", "已完成", "已异常"]
export const ACTION_RULES: Record<string, string> = {"开始加油": "加油中", "完成加油": "已完成", "标记异常": "已异常"}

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
