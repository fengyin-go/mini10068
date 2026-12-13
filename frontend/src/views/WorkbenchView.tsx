import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'

export default function WorkbenchView({ moduleKey }: { moduleKey: string }) {
  const meta = moduleMeta(moduleKey)
  const [rows, setRows] = useState<EntryRow[]>([])
  const [total, setTotal] = useState(0)
  const [errorMessage, setErrorMessage] = useState('')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [showCreate, setShowCreate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createValues, setCreateValues] = useState<Record<string, string>>({})
  const filterFields = useMemo(() => meta.fields.slice(0, 3), [meta])
  const stats = useMemo(() => [
    { label: meta.metrics[0], value: total },
    { label: meta.metrics[1], value: rows.filter((row) => row.status === meta.statuses[1]).length },
    {
      label: meta.metrics[2],
      value: rows.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
    },
  ], [meta, rows, total])

  const requestNumber = useRef(0)
  const reload = useCallback(async () => {
    const current = ++requestNumber.current
    setErrorMessage('')
    try {
      const payload = await listEntries(meta.key, filters)
      if (current !== requestNumber.current) return
      setRows(payload.items)
      setTotal(payload.total)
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
    setShowCreate(true)
  }

  async function submitCreate(event: React.FormEvent) {
    event.preventDefault()
    setCreating(true)
    setErrorMessage('')
    try {
      const result = await createEntry(meta.key, createValues)
      if (!result.ok) throw new Error(result.message)
      setShowCreate(false)
      await reload()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '登记失败')
    } finally {
      setCreating(false)
    }
  }

  async function runAction(action: string, row: EntryRow) {
    setErrorMessage('')
    try {
      const result = await applyAction(meta.key, Number(row.id), action)
      if (!result.ok) throw new Error(result.message)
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
        {stats.map((item) => (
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
            <th>可执行动作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={String(row.id)} data-testid={`row-${row.id}`} data-status={String(row.status)}>
              {meta.fields.map((column) => <td key={column}>{row[column] ?? '—'}</td>)}
              <td>{row.status}</td>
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
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td className="empty-state" colSpan={meta.fields.length + 2}>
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
                  required={meta.fields.slice(0, 3).includes(field)}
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

      <footer className="page-foot">
        <span>共 {total} 条{meta.name}记录</span>
        {errorMessage && <span className="error-text">{errorMessage}</span>}
      </footer>
    </section>
  )
}
