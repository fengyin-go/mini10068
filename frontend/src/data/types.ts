/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

/** 一次动作落账后留下的回执：同请求号重投时原样返回，不再二次改写数据。 */
export type ActionReceipt = {
  receiptNo: string
  module: string
  rowId: number
  action: string
  requestKey: string
  actor: string
  at: string
  status: string
  detail: string
  effects: string[]
}

export type ActionResult = {
  ok: boolean
  message: string
  receipt?: ActionReceipt
  /** 记录已被别处改写时为 true，调用方需要重新读取后再决定。 */
  conflict?: boolean
  replayed?: boolean
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
