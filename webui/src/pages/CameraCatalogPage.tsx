import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Trash2, X, Globe, Terminal, Activity, BookOpen } from 'lucide-react'
import {
  cameraCatalogAPI,
  type CameraCatalogModel,
  type CameraCatalogVendor,
} from '../api/client'
import { useToast } from '../context/ToastContext'
import {
  CONNECTION_FORMAT_LABELS,
  MONITOR_METHOD_LABELS,
  renderRtspTemplate,
} from '../utils/cameraCatalog'

interface VendorFormState {
  id: string | null
  code: string
  name: string
  connection_format: string
  rtsp_main_template: string
  rtsp_sub_template: string
  rtsp_default_port: number
  default_username: string
  default_channel: number
  monitor_method: string
  supports_ssh: boolean
  ssh_port: number
  supports_web: boolean
  web_protocol: string
  web_port: number
  web_path: string
  notes: string
}

interface ModelFormState {
  id: string | null
  vendorId: string
  name: string
  connection_format: string
  rtsp_main_template: string
  rtsp_sub_template: string
  rtsp_default_port: string
  default_username: string
  default_channel: string
  monitor_method: string
  supports_ssh: 'inherit' | 'yes' | 'no'
  ssh_port: string
  supports_web: 'inherit' | 'yes' | 'no'
  web_protocol: string
  web_port: string
  web_path: string
  notes: string
}

const DEFAULT_VENDOR_FORM: VendorFormState = {
  id: null,
  code: '',
  name: '',
  connection_format: 'rtsp',
  rtsp_main_template: 'rtsp://{auth}{host}:{port}/stream=0',
  rtsp_sub_template: 'rtsp://{auth}{host}:{port}/stream=1',
  rtsp_default_port: 554,
  default_username: 'admin',
  default_channel: 1,
  monitor_method: 'rtsp_tcp',
  supports_ssh: false,
  ssh_port: 22,
  supports_web: true,
  web_protocol: 'http',
  web_port: 80,
  web_path: '/',
  notes: '',
}

const PLACEHOLDER_HINT =
  'Подстановки: {auth} (логин:пароль@), {host}, {port}, {user}, {password}, {channel}.'

export default function CameraCatalogPage({ embedded = false }: { embedded?: boolean }) {
  const toast = useToast()
  const [vendors, setVendors] = useState<CameraCatalogVendor[]>([])
  const [formats, setFormats] = useState<string[]>(Object.keys(CONNECTION_FORMAT_LABELS))
  const [monitorMethods, setMonitorMethods] = useState<string[]>(Object.keys(MONITOR_METHOD_LABELS))
  const [loading, setLoading] = useState(true)
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [vendorForm, setVendorForm] = useState<VendorFormState | null>(null)
  const [modelForm, setModelForm] = useState<ModelFormState | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await cameraCatalogAPI.listVendors()
      const list = res.data.vendors || []
      setVendors(list)
      if (res.data.connection_formats?.length) setFormats(res.data.connection_formats)
      if (res.data.monitor_methods?.length) setMonitorMethods(res.data.monitor_methods)
      setSelectedVendorId((prev) =>
        prev && list.some((v) => v.id === prev) ? prev : list[0]?.id ?? null,
      )
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Не удалось загрузить справочник камер')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return vendors
    return vendors.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.code.toLowerCase().includes(q) ||
        (v.models ?? []).some((m) => m.name.toLowerCase().includes(q)),
    )
  }, [vendors, search])

  const selectedVendor = useMemo(
    () => vendors.find((v) => v.id === selectedVendorId) ?? null,
    [vendors, selectedVendorId],
  )

  const openEditVendor = (v: CameraCatalogVendor) => {
    setVendorForm({
      id: v.id,
      code: v.code,
      name: v.name,
      connection_format: v.connection_format,
      rtsp_main_template: v.rtsp_main_template,
      rtsp_sub_template: v.rtsp_sub_template,
      rtsp_default_port: v.rtsp_default_port,
      default_username: v.default_username,
      default_channel: v.default_channel,
      monitor_method: v.monitor_method,
      supports_ssh: v.supports_ssh,
      ssh_port: v.ssh_port,
      supports_web: v.supports_web,
      web_protocol: v.web_protocol,
      web_port: v.web_port,
      web_path: v.web_path,
      notes: v.notes || '',
    })
  }

  const saveVendor = async () => {
    if (!vendorForm) return
    setSaving(true)
    try {
      const common = {
        name: vendorForm.name.trim(),
        connection_format: vendorForm.connection_format,
        rtsp_main_template: vendorForm.rtsp_main_template.trim(),
        rtsp_sub_template: vendorForm.rtsp_sub_template.trim(),
        rtsp_default_port: Number(vendorForm.rtsp_default_port) || 554,
        default_username: vendorForm.default_username.trim(),
        default_channel: Number(vendorForm.default_channel) || 1,
        monitor_method: vendorForm.monitor_method,
        supports_ssh: vendorForm.supports_ssh,
        ssh_port: Number(vendorForm.ssh_port) || 22,
        supports_web: vendorForm.supports_web,
        web_protocol: vendorForm.web_protocol,
        web_port: Number(vendorForm.web_port) || 80,
        web_path: vendorForm.web_path.trim() || '/',
        notes: vendorForm.notes.trim(),
      }
      if (vendorForm.id) {
        await cameraCatalogAPI.updateVendor(vendorForm.id, common)
      } else {
        const res = await cameraCatalogAPI.createVendor({
          ...common,
          code: vendorForm.code.trim().toLowerCase(),
        })
        setSelectedVendorId(res.data.id)
      }
      toast.success('Производитель сохранён')
      setVendorForm(null)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Не удалось сохранить производителя')
    } finally {
      setSaving(false)
    }
  }

  const deleteVendor = async (v: CameraCatalogVendor) => {
    if (!window.confirm(`Удалить производителя «${v.name}» и все его модели?`)) return
    try {
      await cameraCatalogAPI.deleteVendor(v.id)
      toast.success('Производитель удалён')
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Не удалось удалить производителя')
    }
  }

  const openCreateModel = (vendor: CameraCatalogVendor) => {
    setModelForm({
      id: null,
      vendorId: vendor.id,
      name: '',
      connection_format: '',
      rtsp_main_template: '',
      rtsp_sub_template: '',
      rtsp_default_port: '',
      default_username: '',
      default_channel: '',
      monitor_method: '',
      supports_ssh: 'inherit',
      ssh_port: '',
      supports_web: 'inherit',
      web_protocol: '',
      web_port: '',
      web_path: '',
      notes: '',
    })
  }

  const openEditModel = (m: CameraCatalogModel) => {
    setModelForm({
      id: m.id,
      vendorId: m.vendor_id,
      name: m.name,
      connection_format: m.connection_format || '',
      rtsp_main_template: m.rtsp_main_template || '',
      rtsp_sub_template: m.rtsp_sub_template || '',
      rtsp_default_port: m.rtsp_default_port != null ? String(m.rtsp_default_port) : '',
      default_username: m.default_username || '',
      default_channel: m.default_channel != null ? String(m.default_channel) : '',
      monitor_method: m.monitor_method || '',
      supports_ssh: m.supports_ssh == null ? 'inherit' : m.supports_ssh ? 'yes' : 'no',
      ssh_port: m.ssh_port != null ? String(m.ssh_port) : '',
      supports_web: m.supports_web == null ? 'inherit' : m.supports_web ? 'yes' : 'no',
      web_protocol: m.web_protocol || '',
      web_port: m.web_port != null ? String(m.web_port) : '',
      web_path: m.web_path || '',
      notes: m.notes || '',
    })
  }

  const saveModel = async () => {
    if (!modelForm) return
    setSaving(true)
    const toOptInt = (raw: string): number | null => {
      const n = Number(raw.trim())
      return raw.trim() && Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    }
    const toOptBool = (val: 'inherit' | 'yes' | 'no'): boolean | null =>
      val === 'inherit' ? null : val === 'yes'
    try {
      const payload = {
        name: modelForm.name.trim(),
        connection_format: modelForm.connection_format,
        rtsp_main_template: modelForm.rtsp_main_template.trim(),
        rtsp_sub_template: modelForm.rtsp_sub_template.trim(),
        rtsp_default_port: toOptInt(modelForm.rtsp_default_port),
        default_username: modelForm.default_username.trim(),
        default_channel: toOptInt(modelForm.default_channel),
        monitor_method: modelForm.monitor_method,
        supports_ssh: toOptBool(modelForm.supports_ssh),
        ssh_port: toOptInt(modelForm.ssh_port),
        supports_web: toOptBool(modelForm.supports_web),
        web_protocol: modelForm.web_protocol,
        web_port: toOptInt(modelForm.web_port),
        web_path: modelForm.web_path.trim(),
        notes: modelForm.notes.trim(),
      }
      if (modelForm.id) {
        await cameraCatalogAPI.updateModel(modelForm.id, payload)
      } else {
        await cameraCatalogAPI.createModel(modelForm.vendorId, payload)
      }
      toast.success('Модель сохранена')
      setModelForm(null)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Не удалось сохранить модель')
    } finally {
      setSaving(false)
    }
  }

  const deleteModel = async (m: CameraCatalogModel) => {
    if (!window.confirm(`Удалить модель «${m.name}»?`)) return
    try {
      await cameraCatalogAPI.deleteModel(m.id)
      toast.success('Модель удалена')
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Не удалось удалить модель')
    }
  }

  return (
    <div>
      {embedded ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            Форматы подключения, шаблоны RTSP-потоков, мониторинг и доступ по SSH/Web для быстрой настройки новых камер.
          </p>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setVendorForm({ ...DEFAULT_VENDOR_FORM })}
          >
            <Plus size={15} />
            Добавить производителя
          </button>
        </div>
      ) : (
        <div className="page-header">
          <div>
            <h1>Справочник производителей и моделей</h1>
            <p>
              Форматы подключения, шаблоны RTSP-потоков, мониторинг и доступ по SSH/Web для быстрой настройки новых камер.
            </p>
          </div>
          <button
            className="btn btn-primary"
            onClick={() => setVendorForm({ ...DEFAULT_VENDOR_FORM })}
          >
            <Plus size={16} />
            Добавить производителя
          </button>
        </div>
      )}

      {loading ? (
        <div className="spinner" />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(250px, 310px) minmax(0, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          {/* Список производителей */}
          <div className="card" style={{ padding: 12 }}>
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск производителя или модели…"
              style={{ marginBottom: 10, padding: '7px 10px', fontSize: 13 }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '70vh', overflowY: 'auto' }}>
              {filteredVendors.map((v) => {
                const active = v.id === selectedVendor?.id
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVendorId(v.id)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                      background: active ? 'rgba(91, 127, 255, 0.14)' : 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{v.name}</span>
                      <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        {(v.models ?? []).length} мод.
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                      <span className="badge" style={{ fontSize: 10 }}>
                        {CONNECTION_FORMAT_LABELS[v.connection_format] || v.connection_format}
                      </span>
                      {v.supports_ssh && (
                        <span className="badge" style={{ fontSize: 10, color: 'var(--accent)' }}>
                          SSH:{v.ssh_port}
                        </span>
                      )}
                      {v.supports_web && (
                        <span className="badge" style={{ fontSize: 10 }}>
                          {v.web_protocol.toUpperCase()}:{v.web_port}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Карточка выбранного производителя и список моделей */}
          {selectedVendor ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="card">
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <BookOpen size={18} style={{ color: 'var(--accent)' }} />
                      <h2 style={{ margin: 0, fontSize: 20 }}>{selectedVendor.name}</h2>
                      <span className="badge" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>
                        {selectedVendor.code}
                      </span>
                    </div>
                    {selectedVendor.notes && (
                      <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                        {selectedVendor.notes}
                      </p>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn btn-outline btn-sm" onClick={() => openEditVendor(selectedVendor)}>
                      <Pencil size={14} />
                      Изменить
                    </button>
                    {!selectedVendor.is_system && (
                      <button className="btn btn-outline btn-sm" onClick={() => void deleteVendor(selectedVendor)}>
                        <Trash2 size={14} />
                        Удалить
                      </button>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
                    gap: 10,
                    marginBottom: 14,
                  }}
                >
                  <MetaBox
                    icon={<Activity size={14} />}
                    label="Формат / мониторинг"
                    value={`${CONNECTION_FORMAT_LABELS[selectedVendor.connection_format] || selectedVendor.connection_format} · ${MONITOR_METHOD_LABELS[selectedVendor.monitor_method] || selectedVendor.monitor_method}`}
                  />
                  <MetaBox
                    icon={<Terminal size={14} />}
                    label="SSH"
                    value={selectedVendor.supports_ssh ? `Да (порт ${selectedVendor.ssh_port})` : 'Нет'}
                  />
                  <MetaBox
                    icon={<Globe size={14} />}
                    label="Web-интерфейс"
                    value={
                      selectedVendor.supports_web
                        ? `${selectedVendor.web_protocol.toUpperCase()} :${selectedVendor.web_port}${selectedVendor.web_path}`
                        : 'Нет'
                    }
                  />
                  <MetaBox
                    label="По умолчанию"
                    value={`RTSP :${selectedVendor.rtsp_default_port} · ${selectedVendor.default_username || '—'} · кан. ${selectedVendor.default_channel}`}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <TemplatePreviewBox
                    title="Основной поток (main)"
                    template={selectedVendor.rtsp_main_template}
                    port={selectedVendor.rtsp_default_port}
                    user={selectedVendor.default_username || 'admin'}
                    channel={selectedVendor.default_channel}
                  />
                  <TemplatePreviewBox
                    title="Дополнительный поток (sub)"
                    template={selectedVendor.rtsp_sub_template}
                    port={selectedVendor.rtsp_default_port}
                    user={selectedVendor.default_username || 'admin'}
                    channel={selectedVendor.default_channel}
                  />
                </div>
              </div>

              <div className="card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    Модели ({(selectedVendor.models ?? []).length})
                  </h3>
                  <button className="btn btn-primary btn-sm" onClick={() => openCreateModel(selectedVendor)}>
                    <Plus size={14} />
                    Добавить модель
                  </button>
                </div>

                {(selectedVendor.models ?? []).length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                    Отдельные модели пока не добавлены — при выборе «{selectedVendor.name}» используются шаблоны производителя.
                  </p>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 600 }}>
                      <thead>
                        <tr style={{ textAlign: 'left', color: 'var(--text-secondary)', fontSize: 12 }}>
                          <th style={{ padding: '8px 10px' }}>Модель</th>
                          <th style={{ padding: '8px 10px' }}>RTSP / порт</th>
                          <th style={{ padding: '8px 10px' }}>Мониторинг</th>
                          <th style={{ padding: '8px 10px' }}>SSH / Web</th>
                          <th style={{ padding: '8px 10px', width: 150 }} />
                        </tr>
                      </thead>
                      <tbody>
                        {selectedVendor.models.map((m) => (
                          <tr key={m.id} style={{ borderTop: '1px solid var(--border)' }}>
                            <td style={{ padding: '8px 10px' }}>
                              <div style={{ fontWeight: 600 }}>{m.name}</div>
                              {m.notes && (
                                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{m.notes}</div>
                              )}
                            </td>
                            <td style={{ padding: '8px 10px', fontSize: 12, fontFamily: 'ui-monospace, monospace' }}>
                              <div>:{m.effective.rtsp_default_port}</div>
                              <div style={{ color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                                {m.effective.rtsp_main_template}
                              </div>
                            </td>
                            <td style={{ padding: '8px 10px', fontSize: 12 }}>
                              {MONITOR_METHOD_LABELS[m.effective.monitor_method] || m.effective.monitor_method}
                            </td>
                            <td style={{ padding: '8px 10px', fontSize: 12 }}>
                              <div>SSH: {m.effective.supports_ssh ? `:${m.effective.ssh_port}` : '—'}</div>
                              <div>
                                Web:{' '}
                                {m.effective.supports_web
                                  ? `${m.effective.web_protocol}:${m.effective.web_port}`
                                  : '—'}
                              </div>
                            </td>
                            <td style={{ padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <button
                                className="btn btn-outline btn-sm"
                                style={{ marginRight: 6 }}
                                onClick={() => openEditModel(m)}
                              >
                                <Pencil size={13} />
                              </button>
                              <button className="btn btn-outline btn-sm" onClick={() => void deleteModel(m)}>
                                <Trash2 size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="card" style={{ color: 'var(--text-secondary)' }}>
              Выберите производителя слева или добавьте нового.
            </div>
          )}
        </div>
      )}

      {/* Модальное окно производителя */}
      {vendorForm && (
        <div className="modal-overlay" onClick={() => setVendorForm(null)}>
          <div
            className="modal"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 680, width: '100%', maxHeight: '90vh', display: 'flex', flexDirection: 'column', padding: 24 }}
          >
            <div className="modal-header" style={{ marginBottom: 16, paddingBottom: 12, flexShrink: 0 }}>
              <h2 style={{ fontSize: 18 }}>
                {vendorForm.id ? 'Изменение производителя' : 'Новый производитель'}
              </h2>
              <button type="button" className="btn-icon" onClick={() => setVendorForm(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ overflowY: 'auto', flex: 1, minHeight: 0, paddingRight: 4 }}>
              <div className="grid grid-2" style={{ gap: 12 }}>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Название</div>
                  <input
                    className="input"
                    value={vendorForm.name}
                    onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })}
                    placeholder="Trassir / Tiandy"
                  />
                </label>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Код (латиница)</div>
                  <input
                    className="input"
                    value={vendorForm.code}
                    disabled={Boolean(vendorForm.id)}
                    onChange={(e) =>
                      setVendorForm({
                        ...vendorForm,
                        code: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''),
                      })
                    }
                    placeholder="tiandy"
                    style={{ fontFamily: 'ui-monospace, monospace' }}
                  />
                </label>
              </div>

              <div className="grid grid-2" style={{ gap: 12, marginTop: 12 }}>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Формат подключения</div>
                  <select
                    className="input"
                    value={vendorForm.connection_format}
                    onChange={(e) => setVendorForm({ ...vendorForm, connection_format: e.target.value })}
                  >
                    {formats.map((f) => (
                      <option key={f} value={f}>
                        {CONNECTION_FORMAT_LABELS[f] || f}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Способ мониторинга</div>
                  <select
                    className="input"
                    value={vendorForm.monitor_method}
                    onChange={(e) => setVendorForm({ ...vendorForm, monitor_method: e.target.value })}
                  >
                    {monitorMethods.map((m) => (
                      <option key={m} value={m}>
                        {MONITOR_METHOD_LABELS[m] || m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label style={{ display: 'block', marginTop: 12 }}>
                <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
                  Шаблон основного потока (main)
                </div>
                <input
                  className="input"
                  value={vendorForm.rtsp_main_template}
                  onChange={(e) => setVendorForm({ ...vendorForm, rtsp_main_template: e.target.value })}
                  style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }}
                />
              </label>

              <label style={{ display: 'block', marginTop: 10 }}>
                <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
                  Шаблон дополнительного потока (sub)
                </div>
                <input
                  className="input"
                  value={vendorForm.rtsp_sub_template}
                  onChange={(e) => setVendorForm({ ...vendorForm, rtsp_sub_template: e.target.value })}
                  style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }}
                />
              </label>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>{PLACEHOLDER_HINT}</div>

              <div className="grid grid-3" style={{ gap: 12, marginTop: 12 }}>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>RTSP-порт</div>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={65535}
                    value={vendorForm.rtsp_default_port}
                    onChange={(e) => setVendorForm({ ...vendorForm, rtsp_default_port: Number(e.target.value) })}
                  />
                </label>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Логин по умолчанию</div>
                  <input
                    className="input"
                    value={vendorForm.default_username}
                    onChange={(e) => setVendorForm({ ...vendorForm, default_username: e.target.value })}
                  />
                </label>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Канал</div>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    value={vendorForm.default_channel}
                    onChange={(e) => setVendorForm({ ...vendorForm, default_channel: Number(e.target.value) })}
                  />
                </label>
              </div>

              <div className="grid grid-2" style={{ gap: 12, marginTop: 14 }}>
                <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-secondary)' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={vendorForm.supports_ssh}
                      onChange={(e) => setVendorForm({ ...vendorForm, supports_ssh: e.target.checked })}
                    />
                    <span style={{ fontWeight: 600, fontSize: 13 }}>Подключение по SSH</span>
                  </label>
                  {vendorForm.supports_ssh && (
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={65535}
                      value={vendorForm.ssh_port}
                      onChange={(e) => setVendorForm({ ...vendorForm, ssh_port: Number(e.target.value) })}
                      style={{ marginTop: 8 }}
                      placeholder="22"
                    />
                  )}
                </div>

                <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-secondary)' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={vendorForm.supports_web}
                      onChange={(e) => setVendorForm({ ...vendorForm, supports_web: e.target.checked })}
                    />
                    <span style={{ fontWeight: 600, fontSize: 13 }}>Web-интерфейс</span>
                  </label>
                  {vendorForm.supports_web && (
                    <div style={{ display: 'grid', gridTemplateColumns: '85px 80px 1fr', gap: 6, marginTop: 8 }}>
                      <select
                        className="input"
                        value={vendorForm.web_protocol}
                        onChange={(e) => setVendorForm({ ...vendorForm, web_protocol: e.target.value })}
                      >
                        <option value="http">http</option>
                        <option value="https">https</option>
                      </select>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={65535}
                        value={vendorForm.web_port}
                        onChange={(e) => setVendorForm({ ...vendorForm, web_port: Number(e.target.value) })}
                      />
                      <input
                        className="input"
                        value={vendorForm.web_path}
                        onChange={(e) => setVendorForm({ ...vendorForm, web_path: e.target.value })}
                        placeholder="/"
                      />
                    </div>
                  )}
                </div>
              </div>

              <label style={{ display: 'block', marginTop: 12 }}>
                <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Примечание</div>
                <input
                  className="input"
                  value={vendorForm.notes}
                  onChange={(e) => setVendorForm({ ...vendorForm, notes: e.target.value })}
                />
              </label>
            </div>

            <div className="modal-footer" style={{ marginTop: 16, paddingTop: 12, flexShrink: 0 }}>
              <button className="btn btn-outline" onClick={() => setVendorForm(null)} disabled={saving}>
                Отмена
              </button>
              <button
                className="btn btn-primary"
                onClick={() => void saveVendor()}
                disabled={saving || !vendorForm.name.trim() || (!vendorForm.id && vendorForm.code.trim().length < 2)}
              >
                {saving ? 'Сохранение…' : 'Сохранить'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Модальное окно модели (пустые поля наследуются от производителя) */}
      {modelForm && (
        <div className="modal-overlay" onClick={() => setModelForm(null)}>
          <div
            className="modal"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 680, width: '100%', maxHeight: '90vh', display: 'flex', flexDirection: 'column', padding: 24 }}
          >
            <div className="modal-header" style={{ marginBottom: 16, paddingBottom: 12, flexShrink: 0 }}>
              <h2 style={{ fontSize: 18 }}>
                {modelForm.id ? 'Изменение модели' : 'Новая модель камеры'}
              </h2>
              <button type="button" className="btn-icon" onClick={() => setModelForm(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ overflowY: 'auto', flex: 1, minHeight: 0, paddingRight: 4 }}>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 0 }}>
                Оставьте поля пустыми, чтобы автоматически наследовать значения производителя.
              </p>

              <label style={{ display: 'block', marginBottom: 12 }}>
                <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Название модели</div>
                <input
                  className="input"
                  value={modelForm.name}
                  onChange={(e) => setModelForm({ ...modelForm, name: e.target.value })}
                  placeholder="DS-2CD2043G2-I"
                />
              </label>

              <div className="grid grid-2" style={{ gap: 12 }}>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Формат подключения</div>
                  <select
                    className="input"
                    value={modelForm.connection_format}
                    onChange={(e) => setModelForm({ ...modelForm, connection_format: e.target.value })}
                  >
                    <option value="">От производителя</option>
                    {formats.map((f) => (
                      <option key={f} value={f}>
                        {CONNECTION_FORMAT_LABELS[f] || f}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Способ мониторинга</div>
                  <select
                    className="input"
                    value={modelForm.monitor_method}
                    onChange={(e) => setModelForm({ ...modelForm, monitor_method: e.target.value })}
                  >
                    <option value="">От производителя</option>
                    {monitorMethods.map((m) => (
                      <option key={m} value={m}>
                        {MONITOR_METHOD_LABELS[m] || m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label style={{ display: 'block', marginTop: 12 }}>
                <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
                  Шаблон main (переопределение)
                </div>
                <input
                  className="input"
                  value={modelForm.rtsp_main_template}
                  onChange={(e) => setModelForm({ ...modelForm, rtsp_main_template: e.target.value })}
                  placeholder="Оставьте пустым для наследования"
                  style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }}
                />
              </label>

              <label style={{ display: 'block', marginTop: 10 }}>
                <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
                  Шаблон sub (переопределение)
                </div>
                <input
                  className="input"
                  value={modelForm.rtsp_sub_template}
                  onChange={(e) => setModelForm({ ...modelForm, rtsp_sub_template: e.target.value })}
                  placeholder="Оставьте пустым для наследования"
                  style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }}
                />
              </label>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>{PLACEHOLDER_HINT}</div>

              <div className="grid grid-3" style={{ gap: 12, marginTop: 12 }}>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>RTSP-порт</div>
                  <input
                    className="input"
                    type="number"
                    value={modelForm.rtsp_default_port}
                    onChange={(e) => setModelForm({ ...modelForm, rtsp_default_port: e.target.value })}
                    placeholder="От произв."
                  />
                </label>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Логин</div>
                  <input
                    className="input"
                    value={modelForm.default_username}
                    onChange={(e) => setModelForm({ ...modelForm, default_username: e.target.value })}
                    placeholder="От произв."
                  />
                </label>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Канал</div>
                  <input
                    className="input"
                    type="number"
                    value={modelForm.default_channel}
                    onChange={(e) => setModelForm({ ...modelForm, default_channel: e.target.value })}
                    placeholder="От произв."
                  />
                </label>
              </div>

              <div className="grid grid-2" style={{ gap: 12, marginTop: 12 }}>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>SSH</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select
                      className="input"
                      value={modelForm.supports_ssh}
                      onChange={(e) =>
                        setModelForm({
                          ...modelForm,
                          supports_ssh: e.target.value as 'inherit' | 'yes' | 'no',
                        })
                      }
                    >
                      <option value="inherit">От производителя</option>
                      <option value="yes">Да</option>
                      <option value="no">Нет</option>
                    </select>
                    <input
                      className="input"
                      type="number"
                      style={{ maxWidth: 90 }}
                      value={modelForm.ssh_port}
                      onChange={(e) => setModelForm({ ...modelForm, ssh_port: e.target.value })}
                      placeholder="порт"
                    />
                  </div>
                </label>

                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Web</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select
                      className="input"
                      value={modelForm.supports_web}
                      onChange={(e) =>
                        setModelForm({
                          ...modelForm,
                          supports_web: e.target.value as 'inherit' | 'yes' | 'no',
                        })
                      }
                    >
                      <option value="inherit">От производителя</option>
                      <option value="yes">Да</option>
                      <option value="no">Нет</option>
                    </select>
                    <input
                      className="input"
                      type="number"
                      style={{ maxWidth: 90 }}
                      value={modelForm.web_port}
                      onChange={(e) => setModelForm({ ...modelForm, web_port: e.target.value })}
                      placeholder="порт"
                    />
                  </div>
                </label>
              </div>

              <label style={{ display: 'block', marginTop: 12 }}>
                <div style={{ marginBottom: 4, fontSize: 12, color: 'var(--text-secondary)' }}>Примечание</div>
                <input
                  className="input"
                  value={modelForm.notes}
                  onChange={(e) => setModelForm({ ...modelForm, notes: e.target.value })}
                />
              </label>
            </div>

            <div className="modal-footer" style={{ marginTop: 16, paddingTop: 12, flexShrink: 0 }}>
              <button className="btn btn-outline" onClick={() => setModelForm(null)} disabled={saving}>
                Отмена
              </button>
              <button
                className="btn btn-primary"
                onClick={() => void saveModel()}
                disabled={saving || !modelForm.name.trim()}
              >
                {saving ? 'Сохранение…' : 'Сохранить'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function MetaBox({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode
  label: string
  value: string
}) {
  return (
    <div
      style={{
        padding: '10px 12px',
        borderRadius: 8,
        border: '1px solid var(--border)',
        background: 'var(--bg-secondary)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-secondary)', marginBottom: 4 }}>
        {icon}
        <span>{label}</span>
      </div>
      <div style={{ fontSize: 13, fontWeight: 600 }}>{value}</div>
    </div>
  )
}

function TemplatePreviewBox({
  title,
  template,
  port,
  user,
  channel,
}: {
  title: string
  template: string
  port: number
  user: string
  channel: number
}) {
  const sample = renderRtspTemplate(template, {
    host: '192.168.1.50',
    port,
    user,
    password: 'password',
    channel,
  })
  return (
    <div
      style={{
        padding: '9px 12px',
        borderRadius: 8,
        border: '1px solid var(--border)',
        background: 'var(--bg-secondary)',
      }}
    >
      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 3 }}>{title}</div>
      <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12, wordBreak: 'break-all' }}>
        {template || '—'}
      </div>
      {sample && (
        <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11, color: 'var(--text-secondary)', marginTop: 3, wordBreak: 'break-all' }}>
          Пример: {sample}
        </div>
      )}
    </div>
  )
}
