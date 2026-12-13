import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  actionReceipts,
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  moduleMetrics,
  runAction as applyAction,
  updateEntry,
} from '../api/local-service.ts'
import type { ActionReceipt, EntryRow } from '../data/types.ts'

export default function WorkbenchView({ moduleKey }: { moduleKey: string }) {
  const meta = moduleMeta(moduleKey)
  const [rows, setRows] = useState<EntryRow[]>([])
  const [total, setTotal] = useState(0)
  const [metrics, setMetrics] = useState<{ label: string; value: number }[]>([])
  const [receipts, setReceipts] = useState<ActionReceipt[]>([])
  const [errorMessage, setErrorMessage] = useState('')
  const [notice, setNotice] = useState('')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [showCreate, setShowCreate] = useState(false)
  const [editing, setEditing] = useState<EntryRow | null>(null)
  const [creating, setCreating] = useState(false)
  const [createValues, setCreateValues] = useState<Record<string, string>>({})
  const [editValues, setEditValues] = useState<Record<string, string>>({})
  const filterFields = useMemo(() => meta.fields.slice(0, 3), [meta])

  const requestNumber = useRef(0)
  const reload = useCallback(async () => {
    const current = ++requestNumber.current
    setErrorMessage('')
    try {
      const payload = await listEntries(meta.key, filters)
      if (current !== requestNumber.current) return
      setRows(payload.items)
      setTotal(payload.total)
      setMetrics(moduleMetrics(meta.key))
      setReceipts(actionReceipts().filter((receipt) => receipt.module === meta.key).slice(0, 8))
    } catch (error) {
      if (current === requestNumber.current) setErrorMessage(error instanceof Error ? error.message : '业务列表读取失败')
    }
  }, [filters, meta.key])

  useEffect(() => {
    void reload()
  }, [reload])

  function openCreate() {
    setCreateValues(Object.fromEntries(meta.fields.map((field) => [field, ''])))
    setErrorMessage('')
    setNotice('')
    setShowCreate(true)
  }

  function openEdit(row: EntryRow) {
    setEditing(row)
    setEditValues(Object.fromEntries(meta.fields.map((field) => [field, String(row[field] ?? '')])))
    setErrorMessage('')
    setNotice('')
  }

  async function submitCreate(event: React.FormEvent) {
    event.preventDefault()
    setCreating(true)
    setErrorMessage('')
    try {
      const result = await createEntry(meta.key, createValues)
      if (!result.ok) throw new Error(result.message)
      setNotice(result.message)
      setShowCreate(false)
      await reload()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '登记失败')
    } finally {
      setCreating(false)
    }
  }

  async function submitEdit(event: React.FormEvent) {
    event.preventDefault()
    if (!editing) return
    setCreating(true)
    setErrorMessage('')
    try {
      const result = await updateEntry(meta.key, Number(editing.id), editValues, {
        expectedRevision: Number(editing.修订号 ?? 0),
      })
      if (!result.ok) throw new Error(result.message)
      setNotice(result.message)
      setEditing(null)
      await reload()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '修订失败')
    } finally {
      setCreating(false)
    }
  }

  async function runAction(action: string, row: EntryRow) {
    setErrorMessage('')
    setNotice('')
    try {
      const result = await applyAction(meta.key, Number(row.id), action, {
        expectedRevision: Number(row.修订号 ?? 0),
      })
      if (!result.ok) throw new Error(result.message)
      setNotice(result.receipt ? `${result.message}；回执 ${result.receipt.receiptNo}` : result.message)
      await reload()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '操作失败')
    }
  }

  async function exportRows() {
    try {
      await downloadEntries(meta.key, filters)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '导出失败')
    }
  }

  return (
    <section className="page" data-module={meta.key}>
      <header className="page-head">
        <div>
          <h2>{meta.name}</h2>
          <p className="page-desc">{meta.desc}</p>
        </div>
        <div className="page-actions">
          <button className="btn primary" data-testid="open-create" type="button" onClick={openCreate}>
            登记{meta.entity}
          </button>
          <button className="btn" data-testid="export" type="button" onClick={() => void exportRows()}>
            导出{meta.name}清单
          </button>
        </div>
      </header>

      <div className="stat-row">
        {metrics.map((item) => (
          <article key={item.label} className="stat-card">
            <span className="stat-label">{item.label}</span>
            <strong className="stat-value">{item.value}</strong>
          </article>
        ))}
      </div>

      <form className="filter-bar" onSubmit={(event) => { event.preventDefault(); void reload() }}>
        {filterFields.map((field) => (
          <label key={field} className="filter-item">
            <span>{field}</span>
            <input
              data-testid={`filter-${field}`}
              value={filters[field] ?? ''}
              placeholder={`按${field}检索`}
              onChange={(event) => setFilters({ ...filters, [field]: event.target.value })}
            />
          </label>
        ))}
        <button className="btn" data-testid="query" type="submit">查询</button>
        <button
          className="btn ghost"
          data-testid="reset"
          type="button"
          onClick={() => setFilters({})}
        >
          重置条件
        </button>
      </form>

      <div className="table-scroll"><table className="data-table">
        <thead>
          <tr>
            {meta.fields.map((column) => <th key={column}>{column}</th>)}
            <th>当前状态</th>
            <th>修订号</th>
            <th>可执行动作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={String(row.id)} data-testid={`row-${row.id}`} data-status={String(row.status)}>
              {meta.fields.map((column) => <td key={column}>{row[column] ?? '—'}</td>)}
              <td>{row.status}</td>
              <td>{String(row.修订号 ?? 0)}</td>
              <td className="row-actions">
                {meta.actions.map((action) => (
                  <button
                    key={action}
                    className="link"
                    type="button"
                    data-testid={`action-${row.id}-${action}`}
                    onClick={() => void runAction(action, row)}
                  >
                    {action}
                  </button>
                ))}
                <button
                  className="link"
                  type="button"
                  data-testid={`edit-${row.id}`}
                  onClick={() => openEdit(row)}
                >
                  修订
                </button>
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td className="empty-state" colSpan={meta.fields.length + 3}>
                暂无{meta.name}数据，可先登记{meta.entity}
              </td>
            </tr>
          )}
        </tbody>
      </table></div>

      {showCreate && (
        <div className="modal-backdrop" data-testid="create-modal">
          <form className="modal" onSubmit={(event) => void submitCreate(event)}>
            <h3>登记{meta.entity}</h3>
            {meta.fields.map((field) => (
              <label key={field} className="create-field">
                <span>{field}</span>
                <input
                  data-testid={`create-${field}`}
                  value={createValues[field] ?? ''}
                  onChange={(event) => setCreateValues({ ...createValues, [field]: event.target.value })}
                />
              </label>
            ))}
            <div className="page-actions">
              <button className="btn" type="button" onClick={() => setShowCreate(false)}>取消</button>
              <button className="btn primary" data-testid="submit-create" type="submit" disabled={creating}>
                {creating ? '提交中…' : '确认登记'}
              </button>
            </div>
          </form>
        </div>
      )}

      {editing && (
        <div className="modal-backdrop" data-testid="edit-modal">
          <form className="modal" onSubmit={(event) => void submitEdit(event)}>
            <h3>修订{meta.entity}（修订号 {String(editing.修订号 ?? 0)}）</h3>
            {meta.fields.map((field) => (
              <label key={field} className="create-field">
                <span>{field}</span>
                <input
                  data-testid={`edit-${field}`}
                  value={editValues[field] ?? ''}
                  onChange={(event) => setEditValues({ ...editValues, [field]: event.target.value })}
                />
              </label>
            ))}
            <div className="page-actions">
              <button className="btn" type="button" onClick={() => setEditing(null)}>取消</button>
              <button className="btn primary" data-testid="submit-edit" type="submit" disabled={creating}>
                {creating ? '提交中…' : '确认修订'}
              </button>
            </div>
          </form>
        </div>
      )}

      <section className="receipt-panel">
        <h3>最近回执</h3>
        <ul>
          {receipts.map((receipt) => (
            <li key={receipt.receiptNo}>
              <code>{receipt.receiptNo}</code> · {receipt.action} → {receipt.status} · {receipt.detail}
              {receipt.effects.length ? ` · 联动：${receipt.effects.join('；')}` : ''}
            </li>
          ))}
          {!receipts.length && <li className="empty-state">本模块还没有动作回执</li>}
        </ul>
      </section>

      <footer className="page-foot">
        <span>共 {total} 条{meta.name}记录</span>
        {notice && <span className="notice-text">{notice}</span>}
        {errorMessage && <span className="error-text">{errorMessage}</span>}
      </footer>
    </section>
  )
}
