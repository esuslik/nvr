import { useState, useEffect, useRef, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { camerasAPI, cameraGroupsAPI, cameraCatalogAPI, Camera, CameraGroup, CameraCatalogVendor, CameraHealth, HealthIssue } from '../api/client'
import { useAsync } from '../hooks/useApi'
import { useToast } from '../context/ToastContext'
import { usePermissions } from '../context/PermissionsContext'
import VendorBadge from '../components/VendorBadge'
import CameraGroupsModal from '../components/CameraGroupsModal'
import CameraThumb from '../components/CameraThumb'
import { Plus, Trash2, RefreshCw, Eye, Radio, Wifi, WifiOff, Activity, AlertTriangle, FolderCog, LayoutGrid, List, Layers, Search, X, Check, BookOpen } from 'lucide-react'
import { CAMERA_TIMEZONES } from '../utils/cameraTimezone'
import {
  CONNECTION_FORMAT_LABELS,
  MONITOR_METHOD_LABELS,
  getEffectiveProfile,
  renderRtspTemplate,
  templateUsesPlaceholder,
} from '../utils/cameraCatalog'

// Цвет и подпись для уровня здоровья камеры. Один источник правды, чтобы
// карточка и подсказка не расходились.
const HEALTH_STYLE: Record<CameraHealth['level'], { color: string; key: string }> = {
  ok:       { color: 'var(--success, #22c55e)', key: 'camerasPage.healthOk' },
  warning:  { color: 'var(--warning, #f59e0b)', key: 'camerasPage.healthWarning' },
  critical: { color: 'var(--danger, #ef4444)',  key: 'camerasPage.healthCritical' },
  unknown:  { color: 'var(--text-secondary)',   key: 'camerasPage.healthUnknown' },
}

// Подписи к замечаниям о состоянии камеры. Коды приходят с сервера
// (см. backend/internal/service/camera_health_service.go), подпись ставит
// интерфейс — иначе замечание было бы русским на всех языках.
const ISSUE_KEYS: Record<string, string> = {
  metrics_unavailable: 'camerasPage.issueMetricsUnavailable',
  no_stream: 'camerasPage.issueNoStream',
  overload_critical: 'camerasPage.issueOverloadCritical',
  overload_high: 'camerasPage.issueOverloadHigh',
  mem_critical: 'camerasPage.issueMemCritical',
  mem_low: 'camerasPage.issueMemLow',
  sensor_fps: 'camerasPage.issueSensorFps',
  encoder_gaps: 'camerasPage.issueEncoderGaps',
}

// Подписи к причинам, по которым мониторинг камеры недоступен.
const ERROR_KEYS: Record<string, string> = {
  streamer_not_responding: 'camerasPage.errStreamerNotResponding',
  other_openipc_build: 'camerasPage.errOtherOpenIPCBuild',
  openipc_no_majestic: 'camerasPage.errOpenipcNoMajestic',
  not_majestic: 'camerasPage.errNotMajestic',
}

/**
 * Текст замечания по коду.
 *
 * Незнакомый код показываем как есть: список замечаний может пополниться
 * на сервере раньше, чем здесь появится подпись, и терять сведения о
 * неисправности из-за этого нельзя.
 */
function issueText(t: (key: string, params?: Record<string, string>) => string, issue: HealthIssue): string {
  const key = ISSUE_KEYS[issue.code]
  return key ? t(key, issue.params) : issue.code
}

/**
 * Понятная причина, по которой мониторинг камеры недоступен.
 *
 * Сервер может её и не назвать — тогда возвращаем пустую строку, и
 * остаётся только техническая подробность.
 */
function healthErrorText(t: (key: string) => string, code?: string): string {
  if (!code) return ''
  const key = ERROR_KEYS[code]
  return key ? t(key) : code
}

// Плашка здоровья камеры: загрузка CPU, свободная память и fps сенсора.
// Показывается только для камер с Majestic — для остальных метрик нет.
function HealthBadge({ health }: { health?: CameraHealth }) {
  const { t } = useTranslation()
  if (!health || !health.supported) return null
  const style = HEALTH_STYLE[health.level] ?? HEALTH_STYLE.unknown
  const mem = health.mem_available_known !== false && health.mem_available_mb != null
    ? t('camerasPage.megabytes', { value: health.mem_available_mb.toFixed(0) })
    : '—'

  return (
    <div
      title={[
        t('camerasPage.healthState', { level: t(style.key) }),
        health.load1 != null ? t('camerasPage.healthLoad', { value: health.load1.toFixed(2) }) : null,
        t('camerasPage.healthMem', { value: mem }),
        health.isp_fps != null ? t('camerasPage.healthFps', { value: health.isp_fps }) : null,
        health.rtsp_clients != null ? t('camerasPage.healthRtspClients', { value: health.rtsp_clients }) : null,
        health.rtsp_mbps ? t('camerasPage.healthThroughput', { value: health.rtsp_mbps.toFixed(1) }) : null,
        health.night_enabled ? t('camerasPage.healthNight') : null,
        health.issues?.length ? t('camerasPage.healthIssues', { list: health.issues.map((i) => issueText(t, i)).join('; ') }) : null,
      ].filter(Boolean).join('\n')}
      style={{
        display: 'flex', alignItems: 'center', gap: 5,
        background: 'rgba(0,0,0,0.65)', color: '#fff',
        fontSize: 10, padding: '2px 7px', borderRadius: 4,
      }}
    >
      {health.level === 'ok'
        ? <Activity size={10} style={{ color: style.color }} />
        : <AlertTriangle size={10} style={{ color: style.color }} />}
      <span>load {health.load1 != null ? health.load1.toFixed(1) : '—'}</span>
      <span style={{ opacity: 0.5 }}>·</span>
      <span>{mem}</span>
    </div>
  )
}

type CamerasViewMode = 'tiles' | 'list'

const STORAGE_VIEW_MODE = 'nvr.cameras.viewMode'
const STORAGE_GROUPED = 'nvr.cameras.grouped'

// Режим отображения и группировку разделов запоминаем локально, чтобы
// оператору не приходилось заново переключать вид после перезагрузки.
function loadViewMode(): CamerasViewMode {
  try {
    return localStorage.getItem(STORAGE_VIEW_MODE) === 'list' ? 'list' : 'tiles'
  } catch {
    return 'tiles'
  }
}

function loadGrouped(): boolean {
  try {
    return localStorage.getItem(STORAGE_GROUPED) === '1'
  } catch {
    return false
  }
}

export default function CamerasPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const { t } = useTranslation()
  // Добавление и удаление камер — отдельное право: смотреть список можно
  // и без него, а менять состав парка — нет.
  const { can } = usePermissions()
  const canManageCamera = can('cameras.manage')
  const { data: cameras, loading, error, refetch } = useAsync<Camera[]>(() => camerasAPI.list())
  const { data: groupsData, refetch: refetchGroups } = useAsync<CameraGroup[]>(() => cameraGroupsAPI.list(), [])
  const [viewMode, setViewMode] = useState<CamerasViewMode>(loadViewMode)
  const [grouped, setGrouped] = useState<boolean>(loadGrouped)
  // Пустой список означает режим «Все»; массив позволяет выбрать одну или
  // несколько групп (и/или 'ungrouped') через поиск или быстрые кнопки.
  const [selectedFilterGroups, setSelectedFilterGroups] = useState<string[]>([])
  const [groupSearch, setGroupSearch] = useState('')
  const [groupDropdownOpen, setGroupDropdownOpen] = useState(false)
  const groupSearchBoxRef = useRef<HTMLDivElement | null>(null)
  const [groupsModalOpen, setGroupsModalOpen] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [newGroupIds, setNewGroupIds] = useState<string[]>([])
  const [newPrimaryGroupId, setNewPrimaryGroupId] = useState('')
  const [catalogVendors, setCatalogVendors] = useState<CameraCatalogVendor[]>([])
  const [catVendorId, setCatVendorId] = useState('')
  const [catModelId, setCatModelId] = useState('')
  const [rtspPort, setRtspPort] = useState('554')
  const [streamChannel, setStreamChannel] = useState('1')
  const [manualStreams, setManualStreams] = useState(false)
  const [form, setForm] = useState({
    name: '', rtsp_url: '', main_stream: '', sub_stream: '',
    ip: '', mac: '', firmware: '', username: '', password: '', wg_ip: '', timezone: '',
  })

  useEffect(() => {
    if (!showModal || catalogVendors.length > 0) return
    cameraCatalogAPI
      .listVendors()
      .then((res) => setCatalogVendors(res.data.vendors || []))
      .catch(() => {})
  }, [showModal, catalogVendors.length])

  const selectedCatVendor = useMemo(
    () => catalogVendors.find((v) => v.id === catVendorId) ?? null,
    [catalogVendors, catVendorId],
  )
  const selectedCatModel = useMemo(
    () => selectedCatVendor?.models?.find((m) => m.id === catModelId) ?? null,
    [selectedCatVendor, catModelId],
  )
  const activeProfile = useMemo(
    () => getEffectiveProfile(selectedCatVendor, selectedCatModel),
    [selectedCatVendor, selectedCatModel],
  )

  // Пересчитываем RTSP-потоки автоматически при выборе производителя/модели
  // или изменении адреса, порта, канала, логина и пароля.
  useEffect(() => {
    if (!activeProfile || manualStreams) return
    const host = form.ip.trim()
    const port = Number(rtspPort) || activeProfile.rtsp_default_port || 554
    const channel = Number(streamChannel) || activeProfile.default_channel || 1
    const main = host
      ? renderRtspTemplate(activeProfile.rtsp_main_template, {
          host,
          port,
          user: form.username,
          password: form.password,
          channel,
        })
      : ''
    const sub = host
      ? renderRtspTemplate(activeProfile.rtsp_sub_template, {
          host,
          port,
          user: form.username,
          password: form.password,
          channel,
        })
      : ''
    setForm((prev) => {
      if (prev.main_stream === main && prev.sub_stream === sub && prev.rtsp_url === main) {
        return prev
      }
      return { ...prev, main_stream: main, sub_stream: sub, rtsp_url: main }
    })
  }, [activeProfile, manualStreams, form.ip, form.username, form.password, rtspPort, streamChannel])

  const selectCatalogVendor = (vendorId: string) => {
    setCatVendorId(vendorId)
    setCatModelId('')
    setManualStreams(false)
    const v = catalogVendors.find((item) => item.id === vendorId)
    if (!v) return
    setRtspPort(String(v.rtsp_default_port || 554))
    setStreamChannel(String(v.default_channel || 1))
    setForm((prev) => ({
      ...prev,
      username: prev.username || v.default_username || '',
    }))
  }

  const selectCatalogModel = (modelId: string) => {
    setCatModelId(modelId)
    setManualStreams(false)
    const m = selectedCatVendor?.models?.find((item) => item.id === modelId)
    const prof = getEffectiveProfile(selectedCatVendor, m)
    if (!prof) return
    setRtspPort(String(prof.rtsp_default_port || 554))
    setStreamChannel(String(prof.default_channel || 1))
    if (prof.default_username) {
      setForm((prev) => ({ ...prev, username: prev.username || prof.default_username }))
    }
  }
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_VIEW_MODE, viewMode)
    } catch {
      // Хранилище может быть недоступно в приватном режиме — игнорируем.
    }
  }, [viewMode])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_GROUPED, grouped ? '1' : '0')
    } catch {
      // То же: сохранение предпочтения необязательно.
    }
  }, [grouped])

  useEffect(() => {
    if (!groupDropdownOpen) return
    const handleMouseDown = (e: MouseEvent) => {
      if (groupSearchBoxRef.current && !groupSearchBoxRef.current.contains(e.target as Node)) {
        setGroupDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleMouseDown)
    return () => document.removeEventListener('mousedown', handleMouseDown)
  }, [groupDropdownOpen])

  // Здоровье камер запрашиваем только для администратора камер: наблюдателю
  // технические метрики не показываются и лишний запрос не нужен.
  const { data: healthList, refetch: refetchHealth } = useAsync<CameraHealth[]>(
    () => (canManageCamera ? camerasAPI.health() : Promise.resolve({ data: [] } as any)),
    [canManageCamera],
  )
  const healthByCamera = new Map<string, CameraHealth>(
    (healthList ?? []).map((h) => [h.camera_id, h]),
  )
  const problemCount = (healthList ?? []).filter(
    (h) => h.level === 'critical' || h.level === 'warning',
  ).length

  const cameraList = cameras ?? []
  const groups = groupsData ?? []

  // Карта принадлежности камер к группам, счётчики и фильтрация по выбранным
  // группам/поиску считаются по реально доступным оператору камерам.
  const {
    groupsByCamera,
    groupCounts,
    ungroupedCameras,
    activeFilters,
    activeFilterSet,
    matchingSearchGroups,
    filteredCameras,
    sections,
  } = useMemo(() => {
    const byCam = new Map<string, CameraGroup[]>()
    const visibleIds = new Set(cameraList.map((c) => c.id))
    const counts = new Map<string, number>()

    for (const g of groups) {
      let count = 0
      const seenInGroup = new Set<string>()
      for (const camId of g.camera_ids ?? []) {
        if (!visibleIds.has(camId) || seenInGroup.has(camId)) continue
        seenInGroup.add(camId)
        count++
        const list = byCam.get(camId)
        if (list) list.push(g)
        else byCam.set(camId, [g])
      }
      counts.set(g.id, count)
    }

    const ungrouped = cameraList.filter((c) => !(byCam.get(c.id)?.length))
    const validGroupIds = new Set(groups.map((g) => g.id))
    const active = selectedFilterGroups.filter((id) => id === 'ungrouped' || validGroupIds.has(id))
    const filterSet = new Set(active)

    const query = groupSearch.trim().toLowerCase()
    const matchedGroups = query
      ? groups.filter((g) =>
          g.name.toLowerCase().includes(query) || (g.note && g.note.toLowerCase().includes(query)))
      : groups

    let filtered: Camera[]
    if (active.length === 0) {
      filtered = cameraList
    } else {
      const selectedCameraIds = new Set<string>()
      for (const g of groups) {
        if (!filterSet.has(g.id)) continue
        for (const cid of g.camera_ids ?? []) {
          selectedCameraIds.add(cid)
        }
      }
      filtered = cameraList.filter((c) => {
        if (selectedCameraIds.has(c.id)) return true
        if (filterSet.has('ungrouped') && !(byCam.get(c.id)?.length)) return true
        return false
      })
    }

    const resultSections: { key: string; title: string; note?: string; cameras: Camera[] }[] = []
    if (grouped && groups.length > 0) {
      for (const g of groups) {
        if (active.length > 0 && !filterSet.has(g.id)) continue
        const memberSet = new Set(g.camera_ids ?? [])
        const cams = cameraList.filter((c) => memberSet.has(c.id))
        if (cams.length > 0) {
          resultSections.push({ key: g.id, title: g.name, note: g.note, cameras: cams })
        }
      }
      if ((active.length === 0 || filterSet.has('ungrouped')) && ungrouped.length > 0) {
        resultSections.push({ key: 'ungrouped', title: t('camerasPage.filterUngrouped'), cameras: ungrouped })
      }
    } else {
      resultSections.push({ key: active.join(',') || 'all', title: '', cameras: filtered })
    }

    return {
      groupsByCamera: byCam,
      groupCounts: counts,
      ungroupedCameras: ungrouped,
      activeFilters: active,
      activeFilterSet: filterSet,
      matchingSearchGroups: matchedGroups,
      filteredCameras: filtered,
      sections: resultSections,
    }
  }, [cameraList, groups, selectedFilterGroups, groupSearch, grouped, t])

  const toggleFilterGroup = (id: string) => {
    setSelectedFilterGroups((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  const addFilterGroup = (id: string) => {
    setSelectedFilterGroups((prev) => (prev.includes(id) ? prev : [...prev, id]))
  }

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setFormError('')
    try {
      const created = await camerasAPI.create({
        ...form,
        vendor: selectedCatVendor?.code || undefined,
        primary_group_id:
          newPrimaryGroupId && newGroupIds.includes(newPrimaryGroupId) ? newPrimaryGroupId : '',
        ...(selectedCatVendor
          ? {
              catalog_vendor_id: selectedCatVendor.id,
              catalog_model_id: selectedCatModel?.id || '',
              rtsp_port: Number(rtspPort) || activeProfile?.rtsp_default_port || 554,
              stream_channel: Number(streamChannel) || activeProfile?.default_channel || 1,
              ssh_port: activeProfile?.supports_ssh ? activeProfile.ssh_port : undefined,
              web_port: activeProfile?.supports_web ? activeProfile.web_port : undefined,
              web_protocol: activeProfile?.supports_web ? activeProfile.web_protocol : undefined,
              web_path: activeProfile?.supports_web ? activeProfile.web_path : undefined,
            }
          : {}),
      })
      // Привязываем группы сразу после создания камеры, чтобы не плодить
      // отдельный запрос создания без привязки в окне редактирования.
      if (newGroupIds.length > 0 && created.data?.id) {
        try {
          await cameraGroupsAPI.setCameraGroups(created.data.id, newGroupIds)
          refetchGroups()
        } catch {
          toast.error(t('camerasPage.groupSaveFailed'))
        }
      }
      const addedName = form.name
      setShowModal(false)
      setNewGroupIds([])
      setNewPrimaryGroupId('')
      setCatVendorId('')
      setCatModelId('')
      setManualStreams(false)
      setForm({
        name: '', rtsp_url: '', main_stream: '', sub_stream: '',
        ip: '', mac: '', firmware: '', username: '', password: '', wg_ip: '', timezone: '',
      })
      toast.success(t('camerasPage.added', { name: addedName }))
      refetch()
    } catch (err: any) {
      setFormError(err.response?.data?.error || t('camerasPage.formError'))
      toast.error(t('camerasPage.addFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (e: React.MouseEvent, id: string, name: string) => {
    e.stopPropagation()
    if (!confirm(t('camerasPage.confirmDelete', { name }))) return
    try {
      await camerasAPI.delete(id)
      toast.success(t('camerasPage.deleted', { name }))
      refetch()
      refetchGroups()
    } catch {
      toast.error(t('camerasPage.deleteFailed'))
    }
  }

  const toggleNewCameraGroup = (groupId: string) => {
    setNewGroupIds((prev) => {
      const removing = prev.includes(groupId)
      if (removing && newPrimaryGroupId === groupId) {
        setNewPrimaryGroupId('')
      }
      return removing ? prev.filter((id) => id !== groupId) : [...prev, groupId]
    })
  }

  if (loading) return <div className="spinner" />

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{t('camerasPage.title')}</h1>
          <p>
            {t('camerasPage.subtitle')}
            {problemCount > 0 && (
              <span style={{ color: 'var(--warning, #f59e0b)', marginLeft: 8 }}>
                {t('camerasPage.needAttention', { count: problemCount })}
              </span>
            )}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {/* Переключатель компактного списка и сетки плиток */}
          <div style={{
            display: 'inline-flex',
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border)',
            borderRadius: 6,
            padding: 2,
            gap: 2,
          }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setViewMode('tiles')}
              style={{
                background: viewMode === 'tiles' ? 'var(--accent)' : 'transparent',
                color: viewMode === 'tiles' ? '#fff' : 'var(--text-secondary)',
                border: 'none',
              }}
            >
              <LayoutGrid size={14} />
              {t('camerasPage.viewTiles')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setViewMode('list')}
              style={{
                background: viewMode === 'list' ? 'var(--accent)' : 'transparent',
                color: viewMode === 'list' ? '#fff' : 'var(--text-secondary)',
                border: 'none',
              }}
            >
              <List size={14} />
              {t('camerasPage.viewList')}
            </button>
          </div>

          {groups.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${grouped ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setGrouped((prev) => !prev)}
            >
              <Layers size={14} />
              {t('camerasPage.groupByGroups')}
            </button>
          )}

          {can('cameras.manage') && can('settings.manage') && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => navigate('/server?tab=camera-models')}
            >
              <BookOpen size={15} />
              Модели
            </button>
          )}

          {can('cameras.manage') && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setGroupsModalOpen(true)}
            >
              <FolderCog size={15} />
              {t('camerasPage.manageGroups')}
            </button>
          )}

          <button
            className="btn btn-outline btn-sm"
            onClick={() => { refetch(); refetchHealth(); refetchGroups() }}
          >
            <RefreshCw size={16} />
            {t('camerasPage.refresh')}
          </button>
          {can('cameras.manage') && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setNewGroupIds([])
              setNewPrimaryGroupId('')
              setCatVendorId('')
              setCatModelId('')
              setManualStreams(false)
              setFormError('')
              setShowModal(true)
            }}
          >
            <Plus size={18} />
            {t('camerasPage.addCamera')}
          </button>
          )}
        </div>
      </div>

      {error && <p style={{ color: 'var(--danger)', marginBottom: 16 }}>{error}</p>}

      {/* Поиск и мультифильтр по группам камер */}
      {cameraList.length > 0 && groups.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div ref={groupSearchBoxRef} style={{ position: 'relative', flex: '1 1 260px', maxWidth: 380 }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-secondary)',
                  pointerEvents: 'none',
                }}
              />
              <input
                type="text"
                className="input"
                value={groupSearch}
                onFocus={() => setGroupDropdownOpen(true)}
                onChange={(e) => {
                  setGroupSearch(e.target.value)
                  setGroupDropdownOpen(true)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setGroupDropdownOpen(false)
                  } else if (e.key === 'Enter' && matchingSearchGroups.length > 0) {
                    e.preventDefault()
                    const target = matchingSearchGroups.find((g) => !activeFilterSet.has(g.id)) ?? matchingSearchGroups[0]
                    if (activeFilterSet.has(target.id)) toggleFilterGroup(target.id)
                    else addFilterGroup(target.id)
                    setGroupSearch('')
                    setGroupDropdownOpen(false)
                  }
                }}
                placeholder={t('camerasPage.groupSearchPlaceholder')}
                style={{ paddingLeft: 32, paddingRight: groupSearch ? 30 : 12 }}
              />
              {groupSearch && (
                <button
                  type="button"
                  onClick={() => setGroupSearch('')}
                  aria-label={t('common.clear')}
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                    padding: 2,
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <X size={14} />
                </button>
              )}

              {groupDropdownOpen && (
                <div style={{
                  position: 'absolute',
                  top: 'calc(100% + 4px)',
                  left: 0,
                  right: 0,
                  zIndex: 30,
                  maxHeight: 260,
                  overflowY: 'auto',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                  padding: 4,
                }}>
                  {matchingSearchGroups.length === 0 ? (
                    <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--text-secondary)' }}>
                      {t('camerasPage.groupSearchNoMatch')}
                    </div>
                  ) : (
                    matchingSearchGroups.map((g) => {
                      const selected = activeFilterSet.has(g.id)
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => {
                            toggleFilterGroup(g.id)
                            if (groupSearch.trim() !== '') {
                              setGroupSearch('')
                              setGroupDropdownOpen(false)
                            }
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            width: '100%',
                            padding: '7px 10px',
                            border: 'none',
                            borderRadius: 6,
                            cursor: 'pointer',
                            textAlign: 'left',
                            fontSize: 13,
                            color: 'var(--text-primary)',
                            background: selected ? 'rgba(91, 127, 255, 0.16)' : 'transparent',
                          }}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span style={{
                              width: 16,
                              height: 16,
                              borderRadius: 4,
                              flexShrink: 0,
                              border: selected ? 'none' : '1px solid var(--border)',
                              background: selected ? 'var(--accent)' : 'transparent',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}>
                              {selected && <Check size={12} color="#fff" strokeWidth={3} />}
                            </span>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {g.name}
                            </span>
                          </span>
                          <span style={{ fontSize: 11, color: 'var(--text-secondary)', flexShrink: 0 }}>
                            {groupCounts.get(g.id) ?? 0}
                          </span>
                        </button>
                      )
                    })
                  )}
                </div>
              )}
            </div>

            {activeFilters.length > 0 && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setSelectedFilterGroups([])}
              >
                <X size={13} />
                {t('camerasPage.filterClear')}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className={`btn btn-sm ${activeFilters.length === 0 ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setSelectedFilterGroups([])}
            >
              {t('camerasPage.filterAll')} ({cameraList.length})
            </button>
            {groups
              .filter((g) => activeFilterSet.has(g.id) || matchingSearchGroups.some((m) => m.id === g.id))
              .map((g) => {
                const selected = activeFilterSet.has(g.id)
                return (
                  <button
                    key={g.id}
                    type="button"
                    className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => toggleFilterGroup(g.id)}
                    title={g.note || undefined}
                  >
                    {g.name} ({groupCounts.get(g.id) ?? 0})
                    {selected && <X size={12} />}
                  </button>
                )
              })}
            {ungroupedCameras.length > 0 && (
              <button
                type="button"
                className={`btn btn-sm ${activeFilterSet.has('ungrouped') ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => toggleFilterGroup('ungrouped')}
              >
                {t('camerasPage.filterUngrouped')} ({ungroupedCameras.length})
                {activeFilterSet.has('ungrouped') && <X size={12} />}
              </button>
            )}
          </div>
        </div>
      )}

      {!cameras || cameras.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 60, color: 'var(--text-secondary)' }}>
          <p style={{ fontSize: 18, marginBottom: 8 }}>{t('camerasPage.emptyTitle')}</p>
          <p>{t('camerasPage.emptyText')}</p>
        </div>
      ) : filteredCameras.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 48, color: 'var(--text-secondary)' }}>
          <p style={{ fontSize: 15, marginBottom: 12 }}>{t('camerasPage.emptyTitle')}</p>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelectedFilterGroups([])}>
            {t('camerasPage.filterAll')}
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {sections.map((section) => (
            <div key={section.key}>
              {section.title && (
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  marginBottom: 12,
                  paddingBottom: 6,
                  borderBottom: '1px solid var(--border)',
                }}>
                  <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>{section.title}</h2>
                  <span style={{
                    fontSize: 12,
                    padding: '1px 8px',
                    borderRadius: 10,
                    background: 'var(--bg-secondary)',
                    color: 'var(--text-secondary)',
                  }}>
                    {section.cameras.length}
                  </span>
                  {section.note && (
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      — {section.note}
                    </span>
                  )}
                </div>
              )}

              {viewMode === 'tiles' ? (
                <div className="grid grid-3">
                  {section.cameras.map((cam) => {
                    // Выключенная камера — не «нет связи»: её сняли с работы
                    // намеренно, и показывать её аварией нельзя.
                    const isDisabled = !cam.enabled
                    const isOnline = !isDisabled && (cam.status === 'online' || cam.status === 'recording')
                    const hasMainStream = !!(cam.main_stream || cam.rtsp_url)
                    const camGroups = groupsByCamera.get(cam.id) ?? []

                    return (
                    <div
                      key={`${section.key}-${cam.id}`}
                      className="card camera-card"
                      onClick={() => navigate(`/cameras/${cam.id}`)}
                      style={{ cursor: 'pointer' }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
                          <h3 style={{ fontSize: 16, margin: 0, overflowWrap: 'anywhere' }}>{cam.name}</h3>
                          {/* В плитках показываем компактный бейдж без длинного описания:
                              подсказка целиком остаётся в title, иначе узкая колонка
                              ломается на десяток строк и выталкивает превью. */}
                          <VendorBadge vendor={cam.vendor} />
                        </div>
                        <span className={`badge badge-${isDisabled ? 'offline' : isOnline ? (cam.status === 'recording' ? 'recording' : 'online') : 'offline'}`} style={{ flexShrink: 0 }}>
                          <span className={`badge-dot badge-dot-${isOnline ? 'online' : 'offline'}`} />
                          {isDisabled ? t('cameraPage.disabled') : cam.status}
                        </span>
                      </div>

                      {camGroups.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
                          {camGroups.map((g) => (
                            <span
                              key={g.id}
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleFilterGroup(g.id)
                              }}
                              style={{
                                fontSize: 11,
                                padding: '2px 7px',
                                borderRadius: 4,
                                background: 'rgba(91, 127, 255, 0.14)',
                                color: 'var(--accent)',
                                border: '1px solid rgba(91, 127, 255, 0.35)',
                              }}
                            >
                              {g.name}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Превью: статичный кадр с диска, без постоянной RTSP-сессии */}
                      <div className="video-placeholder" style={{ position: 'relative', width: '100%' }}>
                        {isOnline && (
                          <CameraThumb id={cam.id} name={cam.name} />
                        )}
                        {!isOnline && (
                          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <WifiOff size={28} style={{ color: 'var(--text-secondary)', opacity: 0.4 }} />
                          </div>
                        )}
                        <div style={{
                          position: 'absolute', top: 8, left: 8,
                          display: 'flex', gap: 4, flexWrap: 'wrap',
                        }}>
                          {hasMainStream && (
                            <span style={{
                              background: 'rgba(0,0,0,0.65)', color: '#fff',
                              fontSize: 10, padding: '2px 6px', borderRadius: 4,
                            }}>main</span>
                          )}
                          {/* Производитель виден прямо в списке: от него зависит,
                              какие настройки на камере вообще существуют, и при
                              разборе проблемы это первое, что нужно знать. */}
                          <VendorBadge vendor={cam.vendor} />
                        </div>
                        <div style={{ position: 'absolute', top: 8, right: 8 }}>
                          {isOnline ? (
                            <span style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'rgba(0,0,0,0.65)', color: '#fff', fontSize: 11, padding: '2px 8px', borderRadius: 4 }}>
                              <Radio size={10} style={{ color: 'var(--danger)' }} />
                              LIVE
                            </span>
                          ) : (
                            <WifiOff size={16} style={{ color: 'var(--text-secondary)', opacity: 0.5 }} />
                          )}
                        </div>
                        {/* Здоровье: загрузка и память с камеры — только для управляющих камерами */}
                        {canManageCamera && (
                          <div style={{ position: 'absolute', bottom: 8, left: 8 }}>
                            <HealthBadge health={healthByCamera.get(cam.id)} />
                          </div>
                        )}
                      </div>

                      <div style={{ marginTop: 12, fontSize: 13, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {canManageCamera && (
                          <>
                            {cam.ip && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <Wifi size={12} style={{ color: 'var(--accent)' }} />
                                <span style={{ fontFamily: 'monospace' }}>{cam.ip}</span>
                              </div>
                            )}
                            {cam.wg_ip && <div>WireGuard IP: {cam.wg_ip}</div>}
                            {cam.mac && <div style={{ fontSize: 11, fontFamily: 'monospace' }}>MAC: {cam.mac}</div>}
                            {cam.firmware && <div style={{ fontSize: 11 }}>FW: {cam.firmware}</div>}
                            {/* Поясняем проблемы словами: по одному значению load непонятно,
                                что именно случилось с камерой. */}
                            {healthByCamera.get(cam.id)?.issues?.length ? (
                              <div style={{ fontSize: 11, color: HEALTH_STYLE[healthByCamera.get(cam.id)!.level].color }}>
                                {healthByCamera.get(cam.id)!.issues!.map((i) => issueText(t, i)).join(', ')}
                              </div>
                            ) : null}
                            {healthByCamera.get(cam.id)?.error_code && (
                              <div style={{ fontSize: 11 }}>{healthErrorText(t, healthByCamera.get(cam.id)!.error_code)}</div>
                            )}
                            {healthByCamera.get(cam.id)?.error && (
                              <div style={{ fontSize: 11 }}>{healthByCamera.get(cam.id)!.error}</div>
                            )}
                            {cam.main_stream && <div style={{ fontSize: 11, wordBreak: 'break-all' }}>Main: {cam.main_stream.slice(0, 40)}...</div>}
                            {cam.sub_stream && <div style={{ fontSize: 11, wordBreak: 'break-all' }}>Sub: {cam.sub_stream.slice(0, 40)}...</div>}
                            {!cam.main_stream && !cam.sub_stream && cam.rtsp_url && <div style={{ fontSize: 11, wordBreak: 'break-all' }}>RTSP: {cam.rtsp_url.slice(0, 35)}...</div>}
                          </>
                        )}
                        <div style={{ marginTop: 4 }}>{t('camerasPage.addedAt', { date: new Date(cam.created_at).toLocaleDateString() })}</div>
                      </div>

                      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                        <button
                          className="btn btn-outline btn-sm"
                          style={{ flex: 1 }}
                          onClick={(e) => {
                            e.stopPropagation()
                            navigate(`/cameras/${cam.id}`)
                          }}
                        >
                          <Eye size={14} />
                          {t('camerasPage.view')}
                        </button>
                        {can('cameras.manage') && (
                        <button
                          className="btn btn-outline btn-sm"
                          style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
                          onClick={(e) => handleDelete(e, cam.id, cam.name)}
                          title={t('camerasPage.deleteHint')}
                        >
                          <Trash2 size={14} />
                        </button>
                        )}
                      </div>
                    </div>
                  )})}
                </div>
              ) : (
                /* Компактный список: только лёгкие превью-кадры 240px без видеопотоков */
                <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-secondary)', fontSize: 12, textAlign: 'left' }}>
                        <th style={{ padding: '10px 12px', width: 128 }}>{t('camerasPage.colPreview')}</th>
                        <th style={{ padding: '10px 12px' }}>{t('camerasPage.colCamera')}</th>
                        {canManageCamera && <th style={{ padding: '10px 12px' }}>{t('camerasPage.colNetwork')}</th>}
                        {canManageCamera && <th style={{ padding: '10px 12px' }}>{t('camerasPage.colHealth')}</th>}
                        <th style={{ padding: '10px 12px' }}>{t('camerasPage.colStatus')}</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right' }}>{t('camerasPage.colActions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {section.cameras.map((cam) => {
                        const isDisabled = !cam.enabled
                        const isOnline = !isDisabled && (cam.status === 'online' || cam.status === 'recording')
                        const hasMainStream = !!(cam.main_stream || cam.rtsp_url)
                        const hasSubStream = !!cam.sub_stream
                        const camGroups = groupsByCamera.get(cam.id) ?? []
                        const health = healthByCamera.get(cam.id)

                        return (
                          <tr
                            key={`${section.key}-${cam.id}`}
                            onClick={() => navigate(`/cameras/${cam.id}`)}
                            style={{ cursor: 'pointer', borderBottom: '1px solid var(--border)' }}
                          >
                            <td style={{ padding: '8px 12px' }}>
                              <div style={{
                                width: 112,
                                height: 63,
                                borderRadius: 6,
                                overflow: 'hidden',
                                background: '#000',
                                position: 'relative',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                                {isOnline ? (
                                  <CameraThumb id={cam.id} name={cam.name} thumbWidth={240} />
                                ) : (
                                  <WifiOff size={18} style={{ color: 'var(--text-secondary)', opacity: 0.45 }} />
                                )}
                              </div>
                            </td>
                            <td style={{ padding: '8px 12px', verticalAlign: 'middle' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 600, fontSize: 14 }}>{cam.name}</span>
                                <VendorBadge vendor={cam.vendor} />
                              </div>
                              {camGroups.length > 0 && (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                                  {camGroups.map((g) => (
                                    <span
                                      key={g.id}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        toggleFilterGroup(g.id)
                                      }}
                                      style={{
                                        fontSize: 11,
                                        padding: '1px 6px',
                                        borderRadius: 4,
                                        background: 'rgba(91, 127, 255, 0.14)',
                                        color: 'var(--accent)',
                                        border: '1px solid rgba(91, 127, 255, 0.35)',
                                      }}
                                    >
                                      {g.name}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            {canManageCamera && (
                            <td style={{ padding: '8px 12px', verticalAlign: 'middle', color: 'var(--text-secondary)' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                {cam.ip && <span style={{ fontFamily: 'monospace', color: 'var(--text-primary)' }}>{cam.ip}</span>}
                                {hasMainStream && (
                                  <span style={{
                                    background: 'var(--bg-secondary)',
                                    border: '1px solid var(--border)',
                                    fontSize: 10,
                                    padding: '1px 5px',
                                    borderRadius: 4,
                                  }}>main</span>
                                )}
                                {hasSubStream && (
                                  <span style={{
                                    background: 'var(--bg-secondary)',
                                    border: '1px solid var(--border)',
                                    fontSize: 10,
                                    padding: '1px 5px',
                                    borderRadius: 4,
                                  }}>sub</span>
                                )}
                              </div>
                              {health?.issues?.length ? (
                                <div style={{ fontSize: 11, color: HEALTH_STYLE[health.level].color, marginTop: 2 }}>
                                  {health.issues.map((i) => issueText(t, i)).join(', ')}
                                </div>
                              ) : health?.error_code ? (
                                <div style={{ fontSize: 11, marginTop: 2 }}>
                                  {healthErrorText(t, health.error_code)}
                                </div>
                              ) : null}
                            </td>
                            )}
                            {canManageCamera && (
                            <td style={{ padding: '8px 12px', verticalAlign: 'middle' }}>
                              {health?.supported ? (
                                <div style={{ display: 'inline-flex' }}>
                                  <HealthBadge health={health} />
                                </div>
                              ) : (
                                <span style={{ color: 'var(--text-secondary)' }}>—</span>
                              )}
                            </td>
                            )}
                            <td style={{ padding: '8px 12px', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                              <span className={`badge badge-${isDisabled ? 'offline' : isOnline ? (cam.status === 'recording' ? 'recording' : 'online') : 'offline'}`}>
                                <span className={`badge-dot badge-dot-${isOnline ? 'online' : 'offline'}`} />
                                {isDisabled ? t('cameraPage.disabled') : cam.status}
                              </span>
                            </td>
                            <td style={{ padding: '8px 12px', verticalAlign: 'middle', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'inline-flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    navigate(`/cameras/${cam.id}`)
                                  }}
                                  title={t('camerasPage.view')}
                                >
                                  <Eye size={14} />
                                </button>
                                {can('cameras.manage') && (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
                                    onClick={(e) => handleDelete(e, cam.id, cam.name)}
                                    title={t('camerasPage.deleteHint')}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Модальное окно добавления */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div
            className="modal"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 620, maxHeight: '90vh', display: 'flex', flexDirection: 'column', padding: 24 }}
          >
            <div className="modal-header" style={{ marginBottom: 14, paddingBottom: 10, flexShrink: 0 }}>
              <h2 style={{ fontSize: 18 }}>{t('camerasPage.addTitle')}</h2>
              <button type="button" className="btn-icon" onClick={() => setShowModal(false)}>
                <X size={18} />
              </button>
            </div>
            <form
              onSubmit={handleAdd}
              style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
            >
              <div className="modal-body" style={{ overflowY: 'auto', flex: 1, minHeight: 0, paddingRight: 4 }}>
              <label>{t('camerasPage.fieldName')}</label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={t('camerasPage.namePlaceholder')}
                required
              />

              {/* Выбор производителя и модели из справочника */}
              <div className="grid grid-2" style={{ gap: 10 }}>
                <div>
                  <label>Производитель (справочник)</label>
                  <select
                    className="input"
                    value={catVendorId}
                    onChange={(e) => selectCatalogVendor(e.target.value)}
                  >
                    <option value="">— Вручную —</option>
                    {catalogVendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label>Модель</label>
                  <select
                    className="input"
                    value={catModelId}
                    disabled={!selectedCatVendor}
                    onChange={(e) => selectCatalogModel(e.target.value)}
                  >
                    <option value="">— По умолчанию для производителя —</option>
                    {(selectedCatVendor?.models ?? []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {activeProfile && (
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 6,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--border)',
                    background: 'var(--bg-secondary)',
                    marginBottom: 12,
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span className="badge" style={{ fontSize: 10 }}>
                    {CONNECTION_FORMAT_LABELS[activeProfile.connection_format] || activeProfile.connection_format}
                  </span>
                  <span className="badge" style={{ fontSize: 10 }}>
                    Мониторинг: {MONITOR_METHOD_LABELS[activeProfile.monitor_method] || activeProfile.monitor_method}
                  </span>
                  <span className="badge" style={{ fontSize: 10 }}>
                    SSH: {activeProfile.supports_ssh ? `:${activeProfile.ssh_port}` : 'нет'}
                  </span>
                  <span className="badge" style={{ fontSize: 10 }}>
                    Web: {activeProfile.supports_web ? `${activeProfile.web_protocol}:${activeProfile.web_port}` : 'нет'}
                  </span>
                </div>
              )}

              <div className="grid grid-2" style={{ gap: 10 }}>
                <div>
                  <label>{t('camerasPage.fieldIP')}</label>
                  <input
                    value={form.ip}
                    onChange={(e) => setForm({ ...form, ip: e.target.value })}
                    placeholder="192.168.1.75"
                  />
                </div>
                {activeProfile ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div>
                      <label>RTSP-порт</label>
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={rtspPort}
                        onChange={(e) => setRtspPort(e.target.value)}
                        placeholder={String(activeProfile.rtsp_default_port || 554)}
                      />
                    </div>
                    <div>
                      <label>Канал</label>
                      <input
                        type="number"
                        min={1}
                        value={streamChannel}
                        onChange={(e) => setStreamChannel(e.target.value)}
                        disabled={
                          !templateUsesPlaceholder(activeProfile.rtsp_main_template, 'channel') &&
                          !templateUsesPlaceholder(activeProfile.rtsp_sub_template, 'channel')
                        }
                        placeholder="1"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label>WireGuard IP</label>
                    <input
                      value={form.wg_ip}
                      onChange={(e) => setForm({ ...form, wg_ip: e.target.value })}
                      placeholder="10.99.0.10"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-2" style={{ gap: 10 }}>
                <div>
                  <label>{t('camerasPage.fieldLogin')}</label>
                  <input
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder={activeProfile?.default_username || 'root'}
                  />
                </div>
                <div>
                  <label>{t('camerasPage.fieldPassword')}</label>
                  <input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder="••••••••"
                  />
                </div>
              </div>

              {activeProfile && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 8px', cursor: 'pointer', fontSize: 12, color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={manualStreams}
                    onChange={(e) => setManualStreams(e.target.checked)}
                  />
                  <span>Редактировать RTSP-потоки вручную (отключить автосборку по шаблону)</span>
                </label>
              )}

              <label>{t('camerasPage.fieldMain')}</label>
              <input
                value={form.main_stream}
                readOnly={Boolean(activeProfile && !manualStreams)}
                onChange={(e) => {
                  setManualStreams(true)
                  setForm({ ...form, main_stream: e.target.value })
                }}
                placeholder="rtsp://192.168.1.75:554/stream=0"
                style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
              />
              <label>{t('camerasPage.fieldSub')}</label>
              <input
                value={form.sub_stream}
                readOnly={Boolean(activeProfile && !manualStreams)}
                onChange={(e) => {
                  setManualStreams(true)
                  setForm({ ...form, sub_stream: e.target.value })
                }}
                placeholder="rtsp://192.168.1.75:554/stream=1"
                style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
              />
              <label>{t('camerasPage.fieldRtsp')}</label>
              <input
                value={form.rtsp_url}
                readOnly={Boolean(activeProfile && !manualStreams)}
                onChange={(e) => {
                  setManualStreams(true)
                  setForm({ ...form, rtsp_url: e.target.value })
                }}
                placeholder="rtsp://192.168.1.75:554/stream=0"
                style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
              />
              {activeProfile && (
                <div>
                  <label>WireGuard IP</label>
                  <input
                    value={form.wg_ip}
                    onChange={(e) => setForm({ ...form, wg_ip: e.target.value })}
                    placeholder="10.99.0.10"
                  />
                </div>
              )}
              <div className="grid grid-2" style={{ gap: 10 }}>
                <div>
                  <label>{t('camerasPage.fieldMac')}</label>
                  <input
                    value={form.mac}
                    onChange={(e) => setForm({ ...form, mac: e.target.value })}
                    placeholder="aa:bb:cc:dd:ee:ff"
                  />
                </div>
                <div>
                  <label>{t('camerasPage.fieldFirmware')}</label>
                  <input
                    value={form.firmware}
                    onChange={(e) => setForm({ ...form, firmware: e.target.value })}
                    placeholder="SSC338Q"
                  />
                </div>
              </div>
              <label>{t('camerasPage.fieldTimezone')}</label>
              <select
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              >
                <option value="">{t('camerasPage.timezoneDefault')}</option>
                {CAMERA_TIMEZONES.map((z) => (
                  <option key={z.value} value={z.value}>
                    {z.offset} · {t(`cameraTimezones.${z.cityKey}`)} ({z.value})
                  </option>
                ))}
              </select>
              <label>{t('camerasPage.fieldGroups')}</label>
              {groups.length === 0 ? (
                <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 12px' }}>
                  {t('editCameraModal.noGroupsHint')}
                </p>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                  {groups.map((g) => {
                    const checked = newGroupIds.includes(g.id)
                    return (
                      <label
                        key={g.id}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '5px 10px',
                          borderRadius: 6,
                          cursor: 'pointer',
                          fontSize: 13,
                          margin: 0,
                          border: `1px solid ${checked ? 'var(--accent)' : 'var(--border)'}`,
                          background: checked ? 'rgba(91, 127, 255, 0.16)' : 'var(--bg-secondary)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleNewCameraGroup(g.id)}
                          style={{ width: 'auto', margin: 0 }}
                        />
                        <span>{g.name}</span>
                      </label>
                    )
                  })}
                </div>
              )}
              {newGroupIds.length > 0 && (
                <div style={{ marginBottom: 12 }}>
                  <label>{t('editCameraModal.primaryGroup')}</label>
                  <select
                    className="input"
                    style={{ marginBottom: 0 }}
                    value={newGroupIds.includes(newPrimaryGroupId) ? newPrimaryGroupId : ''}
                    onChange={(e) => setNewPrimaryGroupId(e.target.value)}
                  >
                    <option value="">{t('editCameraModal.primaryGroupAuto')}</option>
                    {groups
                      .filter((g) => newGroupIds.includes(g.id))
                      .map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                  </select>
                  <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0 0' }}>
                    {t('editCameraModal.primaryGroupHint')}
                  </p>
                </div>
              )}
              {formError && <p style={{ color: 'var(--danger)', marginBottom: 12, fontSize: 13 }}>{formError}</p>}
              </div>
              <div className="modal-footer" style={{ marginTop: 14, paddingTop: 12, flexShrink: 0 }}>
                <button type="button" className="btn btn-outline" onClick={() => setShowModal(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? t('camerasPage.adding') : t('camerasPage.add')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {groupsModalOpen && (
        <CameraGroupsModal
          groups={groups}
          cameras={cameraList}
          onClose={() => setGroupsModalOpen(false)}
          onChanged={() => refetchGroups()}
        />
      )}
    </div>
  )
}
