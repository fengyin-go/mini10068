import type { EntryRow } from '@/data/types'

export const MODULE = 'visitor'
export const ENTITY = '登船记录'
export const NAME = '登船登记'
export const OPERATION_TERM = "核验登船"
export const FIELDS = ["登船编号", "船舶编号", "访客姓名", "来访事由", "登船时间", "离船时间", "备注"]
export const REQUIRED_FIELDS = ["登船编号", "船舶编号", "访客姓名"]
export const STATUS_ORDER = ["待核验", "已登船", "已离船", "已拒绝"]
export const ACTION_RULES: Record<string, string> = {"核验登船": "已登船", "登记离船": "已离船", "拒绝登船": "已拒绝"}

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
