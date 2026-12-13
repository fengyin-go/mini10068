import type { EntryRow } from '@/data/types'

export const MODULE = 'defect'
export const ENTITY = '缺陷'
export const NAME = '缺陷记录'
export const OPERATION_TERM = "提交评估"
export const FIELDS = ["缺陷编号", "设备编号", "缺陷描述", "严重程度", "发现时间", "发现人", "备注"]
export const REQUIRED_FIELDS = ["缺陷编号", "设备编号", "缺陷描述"]
export const STATUS_ORDER = ["待评估", "已评估", "已修理", "已关闭"]
export const ACTION_RULES: Record<string, string> = {"提交评估": "已评估", "登记修理": "已修理", "关闭缺陷": "已关闭"}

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
