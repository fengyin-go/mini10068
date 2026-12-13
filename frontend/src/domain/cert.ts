import type { EntryRow } from '@/data/types'

export const MODULE = 'cert'
export const ENTITY = '证书'
export const NAME = '证书到期'
export const OPERATION_TERM = "标记临期"
export const FIELDS = ["证书编号", "船舶编号", "证书名称", "签发机构", "有效期至", "维护人", "备注"]
export const REQUIRED_FIELDS = ["证书编号", "船舶编号", "证书名称"]
export const STATUS_ORDER = ["有效", "临期", "已过期", "已换证"]
export const ACTION_RULES: Record<string, string> = {"标记临期": "临期", "标记过期": "已过期", "登记换证": "已换证"}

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
