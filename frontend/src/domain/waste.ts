import type { EntryRow } from '@/data/types'

export const MODULE = 'waste'
export const ENTITY = '废弃物'
export const NAME = '废弃物记录'
export const OPERATION_TERM = "登记暂存"
export const FIELDS = ["废弃物编号", "船舶编号", "废弃物类型", "数量", "处置方式", "记录人", "备注"]
export const REQUIRED_FIELDS = ["废弃物编号", "船舶编号", "废弃物类型"]
export const STATUS_ORDER = ["待处置", "已暂存", "已交接", "已异常"]
export const ACTION_RULES: Record<string, string> = {"登记暂存": "已暂存", "确认交接": "已交接", "标记异常": "已异常"}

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
