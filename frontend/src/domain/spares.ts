import type { EntryRow } from '@/data/types'

export const MODULE = 'spares'
export const ENTITY = '备件'
export const NAME = '备件点检'
export const OPERATION_TERM = "登记偏低"
export const FIELDS = ["备件编号", "备件名称", "所在库位", "在库数量", "最低数量", "点检人", "备注"]
export const REQUIRED_FIELDS = ["备件编号", "备件名称", "所在库位"]
export const STATUS_ORDER = ["充足", "偏低", "缺件", "已申领"]
export const ACTION_RULES: Record<string, string> = {"登记偏低": "偏低", "标记缺件": "缺件", "发起申领": "已申领"}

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
