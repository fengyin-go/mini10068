import type { ActionContext, ActionOutcome, Books } from './shared.ts'
import type { EntryRow } from '../data/types.ts'
import * as vessel from './vessel.ts'
import * as cabin from './cabin.ts'
import * as route from './route.ts'
import * as reading from './reading.ts'
import * as alarm from './alarm.ts'
import * as watch from './watch.ts'
import * as handover from './handover.ts'
import * as oil from './oil.ts'
import * as spares from './spares.ts'
import * as dock from './dock.ts'
import * as cert from './cert.ts'
import * as defect from './defect.ts'
import * as work from './work.ts'
import * as fuel from './fuel.ts'
import * as freshwater from './freshwater.ts'
import * as waste from './waste.ts'
import * as drill from './drill.ts'
import * as visitor from './visitor.ts'
import * as logbook from './logbook.ts'
import * as report from './report.ts'

/** 每个领域模块对外的统一形状：校验、状态机、动作落账与派生指标。 */
export type DomainModule = {
  MODULE: string
  ENTITY: string
  NAME: string
  OPERATION_TERM: string
  FIELDS: string[]
  REQUIRED_FIELDS: string[]
  STATUS_ORDER: string[]
  ACTION_RULES: Record<string, string>
  TERMINAL_STATUSES: string[]
  ABNORMAL_STATUSES: string[]
  validate: (values: Record<string, string>, books?: Books, excludeId?: number) => string[]
  actionTarget: (action: string) => string | undefined
  canApply: (row: EntryRow, action: string, ctx: ActionContext) => string
  applyAction: (row: EntryRow, action: string, ctx: ActionContext) => ActionOutcome
  derive: (rows: EntryRow[], books: Books, now: string) => Record<string, number>
  domainSnapshot: (rows: EntryRow[], books?: Books, now?: string) => Record<string, unknown>
  lookup: (books: Books, code: string) => EntryRow | undefined
}

const DOMAINS = {
  vessel,
  cabin,
  route,
  reading,
  alarm,
  watch,
  handover,
  oil,
  spares,
  dock,
  cert,
  defect,
  work,
  fuel,
  freshwater,
  waste,
  drill,
  visitor,
  logbook,
  report,
}

export const DOMAIN_KEYS = Object.keys(DOMAINS)

export function domainFor(key: string): DomainModule {
  const domain = DOMAINS[key as keyof typeof DOMAINS]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain as unknown as DomainModule
}
