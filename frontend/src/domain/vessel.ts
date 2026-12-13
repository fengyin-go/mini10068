import type { EntryRow } from '@/data/types'

export const MODULE = 'vessel'
export const ENTITY = '船舶'
export const NAME = '船舶登记'
export const OPERATION_TERM = "启用船舶"
export const FIELDS = ["船舶编号", "船名", "船籍港", "总吨位", "投运年份", "船东联系人", "备注"]
export const REQUIRED_FIELDS = ["船舶编号", "船名", "船籍港"]
export const STATUS_ORDER = ["待启用", "在航", "在港", "已停航"]
export const ACTION_RULES: Record<string, string> = {"启用船舶": "在航", "登记在港": "在港", "停航船舶": "已停航"}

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
