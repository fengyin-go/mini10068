import type { EntryRow } from '@/data/types'

export const MODULE = 'freshwater'
export const ENTITY = '淡水记录'
export const NAME = '淡水记录'
export const OPERATION_TERM = "标记偏低"
export const FIELDS = ["淡水编号", "船舶编号", "淡水舱位", "存量吨数", "补充时间", "记录人", "备注"]
export const REQUIRED_FIELDS = ["淡水编号", "船舶编号", "淡水舱位"]
export const STATUS_ORDER = ["充足", "偏低", "已补充", "已异常"]
export const ACTION_RULES: Record<string, string> = {"标记偏低": "偏低", "登记补充": "已补充", "标记异常": "已异常"}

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
