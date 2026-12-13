import test from 'node:test'
import assert from 'node:assert/strict'

import {
  actionReceipts,
  createEntry,
  listEntries,
  runAction,
  updateEntry,
} from '../src/api/local-service.ts'
import { allRows, resetAll } from '../src/data/local-store.ts'
import type { EntryRow } from '../src/data/types.ts'

const NOW = '2026-12-13T09:00:00.000Z'

function rowsOf(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

function pick(key: string, field: string, value: string): EntryRow {
  const row = rowsOf(key).find((item) => String(item[field] ?? '') === value)
  assert.ok(row, `${key} 里找不到 ${field}=${value}`)
  return row
}

function byNote(key: string, note: string): EntryRow | undefined {
  return rowsOf(key).find((row) => String(row.备注 ?? '').includes(note))
}

test('读数超范围确认后落成超范围并生成一条报警', () => {
  resetAll()
  const reading = pick('reading', '读数编号', 'READ-0002')
  const result = runAction('reading', Number(reading.id), '确认读数', {
    now: NOW,
    actor: '周明',
    requestKey: 'reading-confirm-1',
  })
  assert.equal(result.ok, true)
  assert.equal(pick('reading', '读数编号', 'READ-0002').status, '超范围')
  const alarm = byNote('alarm', '来源读数 READ-0002')
  assert.ok(alarm)
  assert.equal(alarm.报警类型, '滑油压力超范围')
  assert.equal(alarm.报警级别, '重要')
  assert.equal(alarm.status, '待处理')
})

test('同一请求号重投只落一次账，回执原样返回', () => {
  resetAll()
  const reading = pick('reading', '读数编号', 'READ-0002')
  const first = runAction('reading', Number(reading.id), '确认读数', {
    now: NOW,
    actor: '周明',
    requestKey: 'reading-confirm-1',
  })
  const second = runAction('reading', Number(reading.id), '确认读数', {
    now: NOW,
    actor: '周明',
    requestKey: 'reading-confirm-1',
  })
  assert.equal(first.ok, true)
  assert.equal(second.replayed, true)
  assert.equal(second.receipt?.receiptNo, first.receipt?.receiptNo)
  assert.equal(rowsOf('alarm').filter((row) => String(row.备注 ?? '').includes('来源读数 READ-0002')).length, 1)
})

test('报警升级生成缺陷，换请求号重投也不会生成第二条', () => {
  resetAll()
  const alarm = pick('alarm', '报警编号', 'ALAR-0001')
  runAction('alarm', Number(alarm.id), '升级报警', { now: NOW, actor: '周明', requestKey: 'alarm-up-1' })
  runAction('alarm', Number(alarm.id), '升级报警', { now: NOW, actor: '周明', requestKey: 'alarm-up-2' })
  const defects = rowsOf('defect').filter((row) => String(row.备注 ?? '').includes('来源报警 ALAR-0001'))
  assert.equal(defects.length, 1)
  assert.equal(defects[0].严重程度, '严重')
  assert.equal(pick('alarm', '报警编号', 'ALAR-0001').status, '已升级')
})

test('缺陷评估生成修理单，完工回写缺陷并扣减备件', () => {
  resetAll()
  const defect = pick('defect', '缺陷编号', 'DEFE-0001')
  runAction('defect', Number(defect.id), '提交评估', { now: NOW, actor: '轮机长', requestKey: 'defect-eval-1' })
  const order = byNote('work', '来源缺陷 DEFE-0001')
  assert.ok(order)
  assert.equal(order.status, '待派工')

  const spare = pick('spares', '备件编号', 'SPAR-0001')
  const blocked = runAction('work', Number(order.id), '确认完工', { now: NOW, actor: '吴刚' })
  assert.equal(blocked.ok, false)

  runAction('work', Number(order.id), '开始修理', { now: NOW, actor: '吴刚', requestKey: 'work-start-1' })
  const running = pick('work', '修理单号', String(order.修理单号))
  updateEntry(
    'work',
    Number(order.id),
    { ...Object.fromEntries(Object.entries(running).map(([key, value]) => [key, String(value ?? '')])), 完工结论: '轴封更换完成', 备注: '备件 SPAR-0001' },
    { now: NOW, actor: '吴刚', expectedRevision: Number(running.修订号 ?? 0) },
  )
  const done = runAction('work', Number(order.id), '确认完工', { now: NOW, actor: '吴刚', requestKey: 'work-done-1' })
  assert.equal(done.ok, true)
  assert.equal(pick('defect', '缺陷编号', 'DEFE-0001').status, '已修理')
  const left = pick('spares', '备件编号', 'SPAR-0001')
  assert.equal(String(left.在库数量), '1')
  assert.equal(left.status, '偏低')
  assert.equal(spare.status, '偏低')
})

test('值班日志提交生成交接单，确认接班转移报警处理人，撤回后还原', () => {
  resetAll()
  const log = pick('watch', '日志编号', 'WATC-0001')
  runAction('watch', Number(log.id), '提交日志', { now: NOW, actor: '周明', requestKey: 'watch-submit-1' })
  const sheet = byNote('handover', '来源日志 WATC-0001')
  assert.ok(sheet)
  assert.equal(sheet.status, '待交接')

  runAction('handover', Number(sheet.id), '发起交接', { now: NOW, actor: '周明', requestKey: 'handover-send-1' })
  const waiting = pick('handover', '交接单号', String(sheet.交接单号))
  const blocked = runAction('handover', Number(sheet.id), '确认接班', { now: NOW, actor: '陈亮' })
  assert.equal(blocked.ok, false)
  updateEntry(
    'handover',
    Number(sheet.id),
    { ...Object.fromEntries(Object.entries(waiting).map(([key, value]) => [key, String(value ?? '')])), 接班人: '陈亮' },
    { now: NOW, actor: '陈亮', expectedRevision: Number(waiting.修订号 ?? 0) },
  )
  runAction('handover', Number(sheet.id), '确认接班', { now: NOW, actor: '陈亮', requestKey: 'handover-ack-1' })
  const moved = rowsOf('alarm').filter((row) => String(row.备注 ?? '').includes(`交接单 ${sheet.交接单号}`))
  assert.equal(moved.length, 2)
  assert.ok(moved.every((row) => String(row.处理人) === '陈亮'))

  runAction('handover', Number(sheet.id), '撤回交接', { now: NOW, actor: '陈亮', requestKey: 'handover-revoke-1' })
  const restored = pick('alarm', '报警编号', 'ALAR-0001')
  assert.equal(String(restored.处理人), '')
  assert.ok(!String(restored.备注 ?? '').includes(`交接单 ${sheet.交接单号}`))
})

test('坞修开工停用设备，验收后恢复运行', () => {
  resetAll()
  const dock = pick('dock', '坞修单号', 'DOCK-0001')
  runAction('dock', Number(dock.id), '开始坞修', { now: NOW, actor: '林海生', requestKey: 'dock-start-1' })
  assert.equal(pick('cabin', '设备编号', 'CABI-0004').status, '停用中')
  runAction('dock', Number(dock.id), '登记完工', { now: NOW, actor: '林海生', requestKey: 'dock-done-1' })
  const blocked = runAction('dock', Number(dock.id), '验收坞修', { now: NOW, actor: '林海生' })
  assert.equal(blocked.ok, false)
  const current = pick('dock', '坞修单号', 'DOCK-0001')
  updateEntry(
    'dock',
    Number(dock.id),
    { ...Object.fromEntries(Object.entries(current).map(([key, value]) => [key, String(value ?? '')])), 验收结论: '密封更换合格' },
    { now: NOW, actor: '林海生', expectedRevision: Number(current.修订号 ?? 0) },
  )
  runAction('dock', Number(dock.id), '验收坞修', { now: NOW, actor: '林海生', requestKey: 'dock-accept-1' })
  assert.equal(pick('cabin', '设备编号', 'CABI-0004').status, '运行中')
})

test('证书过期拦住船舶启用，换证后才能启用', () => {
  resetAll()
  const vessel = pick('vessel', '船舶编号', 'VESS-0003')
  const blocked = runAction('vessel', Number(vessel.id), '启用船舶', { now: NOW, actor: '林海生' })
  assert.equal(blocked.ok, false)
  const cert = pick('cert', '证书编号', 'CERT-0003')
  runAction('cert', Number(cert.id), '登记换证', { now: NOW, actor: '林海生', requestKey: 'cert-renew-1' })
  const renewed = pick('cert', '证书编号', 'CERT-0003')
  assert.equal(renewed.status, '已换证')
  assert.equal(String(renewed.有效期至), '2027-12-13')
  const allowed = runAction('vessel', Number(vessel.id), '启用船舶', { now: NOW, actor: '林海生', requestKey: 'vessel-on-1' })
  assert.equal(allowed.ok, true)
  assert.equal(pick('vessel', '船舶编号', 'VESS-0003').status, '在航')
})

test('报告编制按设备归属与周期汇总缺陷和报警', () => {
  resetAll()
  const report = pick('report', '报告编号', 'REPO-0001')
  runAction('report', Number(report.id), '编制报告', { now: NOW, actor: '轮机长', requestKey: 'report-build-1' })
  const built = pick('report', '报告编号', 'REPO-0001')
  assert.equal(String(built.缺陷数量), '1')
  assert.equal(String(built.报警数量), '3')
  assert.equal(built.status, '已编制')
})

test('修订号不一致时按冲突拒绝，不覆盖别处改写', () => {
  resetAll()
  const reading = pick('reading', '读数编号', 'READ-0001')
  const stale = runAction('reading', Number(reading.id), '确认读数', {
    now: NOW,
    actor: '周明',
    expectedRevision: 99,
  })
  assert.equal(stale.ok, false)
  assert.equal(stale.conflict, true)
  assert.equal(pick('reading', '读数编号', 'READ-0001').status, '待确认')
})

test('重复业务编号与未知设备都会被校验拦下', () => {
  resetAll()
  const duplicate = createEntry('vessel', {
    船舶编号: 'VESS-0001',
    船名: '重复船名',
    船籍港: '舟山',
    总吨位: '1000',
    投运年份: '2020',
    船东联系人: '林海生',
    备注: '',
  })
  assert.equal(duplicate.ok, false)
  const unknownDevice = createEntry('reading', {
    读数编号: 'READ-9001',
    设备编号: 'CABI-9999',
    读数项目: '排气温度',
    实测数值: '400',
    标准范围: '380-450',
    记录人: '周明',
    备注: '',
  })
  assert.equal(unknownDevice.ok, false)
})

test('备件偏低与缺件判定按在库数量执行', () => {
  resetAll()
  const enough = pick('spares', '备件编号', 'SPAR-0002')
  const rejected = runAction('spares', Number(enough.id), '登记偏低', { now: NOW, actor: '吴刚' })
  assert.equal(rejected.ok, false)
  const low = pick('spares', '备件编号', 'SPAR-0001')
  const accepted = runAction('spares', Number(low.id), '发起申领', { now: NOW, actor: '吴刚', requestKey: 'spare-claim-1' })
  assert.equal(accepted.ok, true)
  assert.equal(pick('spares', '备件编号', 'SPAR-0001').status, '已申领')
})

test('每次动作都留下可回查的回执', () => {
  resetAll()
  const reading = pick('reading', '读数编号', 'READ-0003')
  runAction('reading', Number(reading.id), '标记超范围', { now: NOW, actor: '吴刚', requestKey: 'receipt-check-1' })
  const receipt = actionReceipts()[0]
  assert.equal(receipt.requestKey, 'receipt-check-1')
  assert.equal(receipt.module, 'reading')
  assert.ok(receipt.effects.some((note) => note.startsWith('alarm:')))
  assert.equal(listEntries('reading').total, rowsOf('reading').length)
})
