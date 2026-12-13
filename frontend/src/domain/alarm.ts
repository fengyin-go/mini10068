import type { EntryRow } from '@/data/types'

export const MODULE = 'alarm'
export const ENTITY = '报警'
export const NAME = '报警记录'
export const OPERATION_TERM = "接手处理"
export const FIELDS = ["报警编号", "设备编号", "报警类型", "报警级别", "发生时间", "处理人", "备注"]
export const REQUIRED_FIELDS = ["报警编号", "设备编号", "报警类型"]
export const STATUS_ORDER = ["待处理", "处理中", "已解除", "已升级"]
export const ACTION_RULES: Record<string, string> = {"接手处理": "处理中", "解除报警": "已解除", "升级报警": "已升级"}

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
