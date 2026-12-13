import type { EntryRow } from '@/data/types'

export const MODULE = 'oil'
export const ENTITY = '油样'
export const NAME = '油液取样'
export const OPERATION_TERM = "送检油样"
export const FIELDS = ["油样编号", "设备编号", "油品名称", "取样时间", "化验结论", "取样人", "备注"]
export const REQUIRED_FIELDS = ["油样编号", "设备编号", "油品名称"]
export const STATUS_ORDER = ["待送检", "检测中", "已出结论", "已复检"]
export const ACTION_RULES: Record<string, string> = {"送检油样": "检测中", "登记结论": "已出结论", "发起复检": "已复检"}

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
