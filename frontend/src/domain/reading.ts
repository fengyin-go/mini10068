import type { EntryRow } from '@/data/types'

export const MODULE = 'reading'
export const ENTITY = '读数'
export const NAME = '读数记录'
export const OPERATION_TERM = "确认读数"
export const FIELDS = ["读数编号", "设备编号", "读数项目", "实测数值", "标准范围", "记录人", "备注"]
export const REQUIRED_FIELDS = ["读数编号", "设备编号", "读数项目"]
export const STATUS_ORDER = ["待确认", "已确认", "超范围", "已复测"]
export const ACTION_RULES: Record<string, string> = {"确认读数": "已确认", "标记超范围": "超范围", "完成复测": "已复测"}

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
