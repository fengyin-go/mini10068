import { SEED_ROWS } from './seed.ts'
import type { ActionReceipt, EntryRow } from './types.ts'

// 本地持久化：台账与动作回执都放在 localStorage 里，刷新、关掉再打开都还在。
// 没有浏览器环境时退化成进程内缓存，方便在 Node 里跑关键链路断言。
const STORAGE_KEY = 'engine-room-watch:entries'
const RECEIPT_KEY = 'engine-room-watch:receipts'
const RECEIPT_LIMIT = 500

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage)
}

function readJson<T>(key: string, fallback: T): T {
  if (!hasStorage()) return fallback
  const raw = window.localStorage.getItem(key)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  if (!hasStorage()) return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 存储写满时保留内存态，至少当前会话内动作不会丢
  }
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (!hasStorage()) return fallback
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    writeJson(STORAGE_KEY, fallback)
    return fallback
  }
  const parsed = readJson<Record<string, EntryRow[]>>(STORAGE_KEY, fallback)
  return { ...fallback, ...parsed }
}

let cache: Record<string, EntryRow[]> | null = null
let receiptCache: ActionReceipt[] | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) cache = readStorage()
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

/** 一次动作可能同时改写多个模块，这里整份落盘保证不会出现半份台账。 */
export function saveBooks(next: Record<string, EntryRow[]>): void {
  cache = next
  writeJson(STORAGE_KEY, next)
}

export function saveRows(key: string, rows: EntryRow[]): void {
  saveBooks({ ...allRows(), [key]: rows })
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function resetAll(): Record<string, EntryRow[]> {
  const next = clone(SEED_ROWS)
  saveBooks(next)
  receiptCache = []
  writeJson(RECEIPT_KEY, receiptCache)
  return next
}

export function receipts(): ActionReceipt[] {
  if (receiptCache === null) receiptCache = readJson<ActionReceipt[]>(RECEIPT_KEY, [])
  return receiptCache
}

/** 幂等键：同一个请求号只落一次账，重投时原样返回已有回执。 */
export function findReceipt(requestKey: string): ActionReceipt | undefined {
  return receipts().find((receipt) => receipt.requestKey === requestKey)
}

export function saveReceipt(receipt: ActionReceipt): void {
  const next = [...receipts().filter((item) => item.requestKey !== receipt.requestKey), receipt]
  receiptCache = next.slice(-RECEIPT_LIMIT)
  writeJson(RECEIPT_KEY, receiptCache)
}

export function storageKey(): string {
  return STORAGE_KEY
}

export function receiptKey(): string {
  return RECEIPT_KEY
}
