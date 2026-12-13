import type { EntryRow } from '@/data/types'

export const MODULE = 'drill'
export const ENTITY = '演练记录'
export const NAME = '应急演练'
export const OPERATION_TERM = "登记演练"
export const FIELDS = ["演练编号", "船舶编号", "演练科目", "演练时间", "参演人数", "评估结论", "备注"]
export const REQUIRED_FIELDS = ["演练编号", "船舶编号", "演练科目"]
export const STATUS_ORDER = ["待安排", "已演练", "已评估", "已整改"]
export const ACTION_RULES: Record<string, string> = {"登记演练": "已演练", "提交评估": "已评估", "登记整改": "已整改"}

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
