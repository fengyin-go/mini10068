import * as vessel from './vessel'
import * as cabin from './cabin'
import * as route from './route'
import * as reading from './reading'
import * as alarm from './alarm'
import * as watch from './watch'
import * as handover from './handover'
import * as oil from './oil'
import * as spares from './spares'
import * as dock from './dock'
import * as cert from './cert'
import * as defect from './defect'
import * as work from './work'
import * as fuel from './fuel'
import * as freshwater from './freshwater'
import * as waste from './waste'
import * as drill from './drill'
import * as visitor from './visitor'
import * as logbook from './logbook'
import * as report from './report'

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

export function domainFor(key: string) {
  const domain = DOMAINS[key as keyof typeof DOMAINS]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
