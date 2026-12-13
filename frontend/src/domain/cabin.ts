import type { EntryRow } from '@/data/types'

export const MODULE = 'cabin'
export const ENTITY = '机舱设备'
export const NAME = '机舱设备'
export const OPERATION_TERM = "启用设备"
export const FIELDS = ["设备编号", "设备名称", "所属船舶", "安装位置", "额定参数", "责任人", "备注"]
export const REQUIRED_FIELDS = ["设备编号", "设备名称", "所属船舶"]
export const STATUS_ORDER = ["待启用", "运行中", "停用中", "已拆解"]
export const ACTION_RULES: Record<string, string> = {"启用设备": "运行中", "停用设备": "停用中", "拆解设备": "已拆解"}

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
