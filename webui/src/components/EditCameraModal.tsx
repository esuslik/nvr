import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Save, Loader2, PlugZap, CheckCircle2, XCircle } from 'lucide-react'
import {
  cameraCatalogAPI,
  cameraGroupsAPI,
  camerasAPI,
  type Camera,
  type CameraCatalogVendor,
  type CameraGroup,
  type StreamProbeResult,
} from '../api/client'
import { CAMERA_TIMEZONES } from '../utils/cameraTimezone'
import { getEffectiveProfile, renderRtspTemplate } from '../utils/cameraCatalog'
import { streamProbeText } from '../utils/streamProbe'

interface Props {
  camera: Camera
  onClose: () => void
  onSaved: () => void
}

/**
 * Модальное окно редактирования камеры.
 * Креды (username/password) хранятся в settings и приходят с бэкенда,
 * поэтому их можно отредактировать, не вводя заново.
 */
export default function EditCameraModal({ camera, onClose, onSaved }: Props) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    name: camera.name || '',
    ip: camera.ip || '',
    mac: camera.mac || '',
    firmware: camera.firmware || '',
    timezone: camera.timezone || '',
    main_stream: camera.main_stream || '',
    sub_stream: camera.sub_stream || '',
    rtsp_url: camera.rtsp_url || '',
    wg_ip: camera.wg_ip || '',
    username: (camera.settings?.username as string) || '',
    password: (camera.settings?.password as string) || '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ptz, setPtz] = useState(!!camera.ptz)
  // Номер канала для внешнего RTSP-доступа. Пустая строка означает
  // «не публиковать»: камера останется доступна только внутри системы.
  const [channel, setChannel] = useState(
    camera.channel_number != null ? String(camera.channel_number) : '',
  )
  // Результаты проверки по каждому потоку: 'main' и 'sub'.
  const [probe, setProbe] = useState<Record<string, StreamProbeResult | null>>({})
  const [probing, setProbing] = useState<string | null>(null)
  const [allGroups, setAllGroups] = useState<CameraGroup[]>([])
  const [initialGroupIds, setInitialGroupIds] = useState<string[]>([])
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([])
  const [primaryGroupId, setPrimaryGroupId] = useState(camera.primary_group_id || '')
  const [groupsLoaded, setGroupsLoaded] = useState(false)
  const [catalogVendors, setCatalogVendors] = useState<CameraCatalogVendor[]>([])
  const [catVendorId, setCatVendorId] = useState(String(camera.settings?.catalog_vendor_id || ''))
  const [catModelId, setCatModelId] = useState(String(camera.settings?.catalog_model_id || ''))
  const [rtspPort, setRtspPort] = useState(
    camera.settings?.rtsp_port ? String(camera.settings.rtsp_port) : '554',
  )
  const [streamChannel, setStreamChannel] = useState(
    camera.settings?.stream_channel ? String(camera.settings.stream_channel) : '1',
  )

  useEffect(() => {
    let alive = true
    cameraCatalogAPI
      .listVendors()
      .then((res) => {
        if (alive) setCatalogVendors(res.data.vendors || [])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const selectedCatVendor = catalogVendors.find((v) => v.id === catVendorId) ?? null
  const selectedCatModel = selectedCatVendor?.models?.find((m) => m.id === catModelId) ?? null
  const activeProfile = getEffectiveProfile(selectedCatVendor, selectedCatModel)

  // Пересборка RTSP-потоков по явному нажатию кнопки: не затирает рабочие
  // замаскированные URL при простом открытии карточки камеры.
  const applyTemplateToStreams = () => {
    if (!activeProfile) return
    const host = form.ip.trim()
    if (!host) {
      setError('Сначала укажите IP-адрес или домен камеры.')
      return
    }
    const port = Number(rtspPort) || activeProfile.rtsp_default_port || 554
    const channel = Number(streamChannel) || activeProfile.default_channel || 1
    const main = renderRtspTemplate(activeProfile.rtsp_main_template, {
      host,
      port,
      user: form.username,
      password: form.password,
      channel,
    })
    const sub = renderRtspTemplate(activeProfile.rtsp_sub_template, {
      host,
      port,
      user: form.username,
      password: form.password,
      channel,
    })
    setForm((prev) => ({
      ...prev,
      main_stream: main || prev.main_stream,
      sub_stream: sub || prev.sub_stream,
      rtsp_url: main || prev.rtsp_url,
    }))
    setProbe({})
    setError(null)
  }

  useEffect(() => {
    let alive = true
    cameraGroupsAPI
      .list()
      .then((res) => {
        if (!alive) return
        const list = res.data || []
        const mine = list.filter((g) => g.camera_ids.includes(camera.id)).map((g) => g.id)
        setAllGroups(list)
        setInitialGroupIds(mine)
        setSelectedGroupIds(mine)
        setGroupsLoaded(true)
      })
      .catch(() => {
        if (alive) setGroupsLoaded(false)
      })
    return () => {
      alive = false
    }
  }, [camera.id])

  const toggleGroup = (groupId: string) => {
    setSelectedGroupIds((prev) => {
      const removing = prev.includes(groupId)
      if (removing && primaryGroupId === groupId) {
        // Сбрасываем основную группу, если камера из неё исключена: иначе
        // при сохранении осталась бы ссылка на чужую группу.
        setPrimaryGroupId('')
      }
      return removing ? prev.filter((id) => id !== groupId) : [...prev, groupId]
    })
  }

  // Пароль с сервера больше не приходит — показываем маску в placeholder,
  // если у камеры уже сохранён пароль в settings или внутри RTSP-строки.
  const hasSavedPassword =
    Boolean(camera.settings?.has_password) ||
    [camera.main_stream, camera.sub_stream, camera.rtsp_url].some((u) => u?.includes('*****'))

  /**
   * Проверяет поток перед сохранением.
   *
   * Отправляем адрес (при наличии — с ***** вместо сохранённого пароля)
   * и camera_id: сервер восстановит скрытый пароль на своей стороне и
   * проверит ровно то, что потом получит go2rtc.
   */
  const runProbe = async (kind: 'main' | 'sub') => {
    const url = kind === 'main' ? form.main_stream : form.sub_stream
    if (!url.trim()) {
      // Код тот же, что вернул бы сервер: подпись собирается общим разбором,
      // поэтому здесь нет отдельной строки перевода.
      setProbe(prev => ({ ...prev, [kind]: { ok: false, code: 'url_empty', has_audio: false } }))
      return
    }
    setProbing(kind)
    try {
      const res = await camerasAPI.probeStream({
        rtsp_url: url,
        username: form.username,
        password: form.password,
        camera_id: camera.id,
      })
      setProbe(prev => ({ ...prev, [kind]: res.data }))
    } catch {
      setProbe(prev => ({ ...prev, [kind]: { ok: false, code: 'request_failed', has_audio: false } }))
    } finally {
      setProbing(null)
    }
  }

  const set = (field: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(prev => ({ ...prev, [field]: e.target.value }))

  /**
   * Обновляет поле потока и, если из адреса виден хост, подставляет IP.
   *
   * IP нужен для PTZ, SSH-команд и снапшотов — без него часть функций
   * камеры не работает. Тянуть его вручную из RTSP-строки неудобно,
   * а адрес всегда содержит нужный хост.
   */
  const setStream = (field: 'main_stream' | 'sub_stream') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value
    setForm(prev => ({ ...prev, [field]: value }))
    // Ранее выполненная проверка относилась к старому адресу — сбрасываем,
    // чтобы не показывать устаревший результат.
    setProbe(prev => ({ ...prev, [field === 'main_stream' ? 'main' : 'sub']: null }))

    if (field !== 'main_stream') return
    const host = extractHost(value)
    if (host) setForm(prev => ({ ...prev, ip: host }))
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)

    // Отправляем только изменённые поля — бэкенд перерегистрирует потоки
    // в go2rtc, если поменялись адреса или креды.
    // Тип расширен числом: номер канала передаётся как число.
    const payload: Record<string, string | number> = {}
    if (form.name !== camera.name) payload.name = form.name
    if (form.ip !== (camera.ip || '')) payload.ip = form.ip
    if (form.mac !== (camera.mac || '')) payload.mac = form.mac
    if (form.firmware !== (camera.firmware || '')) payload.firmware = form.firmware
    if (form.timezone !== (camera.timezone || '')) payload.timezone = form.timezone
    if (form.main_stream !== (camera.main_stream || '')) payload.main_stream = form.main_stream
    if (form.sub_stream !== (camera.sub_stream || '')) payload.sub_stream = form.sub_stream
    if (form.rtsp_url !== (camera.rtsp_url || '')) payload.rtsp_url = form.rtsp_url
    if (form.wg_ip !== (camera.wg_ip || '')) payload.wg_ip = form.wg_ip
    // ptz — булево поле, тип payload расширяем через any при отправке.
    const ptzChanged = ptz !== !!camera.ptz

    // Номер канала меняет внешний адрес потока. Пустое значение снимает
    // камеру с публикации (бэкенд трактует 0 как «убрать адрес»).
    const oldChannel = camera.channel_number ?? 0
    const newChannel = channel.trim() === '' ? 0 : Number(channel)
    const channelChanged = newChannel !== oldChannel
    if (channelChanged) {
      if (newChannel !== 0 && (!Number.isInteger(newChannel) || newChannel < 1)) {
        setSaving(false)
        setError(t('editCameraModal.channelNumberInvalid'))
        return
      }
      payload.channel_number = newChannel
    }

    const oldUser = (camera.settings?.username as string) || ''
    const oldPass = (camera.settings?.password as string) || ''
    if (form.username !== oldUser) payload.username = form.username
    if (form.password !== oldPass) payload.password = form.password

    const oldCatVendor = String(camera.settings?.catalog_vendor_id || '')
    const oldCatModel = String(camera.settings?.catalog_model_id || '')
    const oldRtspPort = camera.settings?.rtsp_port ? String(camera.settings.rtsp_port) : '554'
    const oldStreamCh = camera.settings?.stream_channel ? String(camera.settings.stream_channel) : '1'
    if (catVendorId !== oldCatVendor) {
      payload.catalog_vendor_id = catVendorId
      if (selectedCatVendor?.code) payload.vendor = selectedCatVendor.code
    }
    if (catModelId !== oldCatModel) payload.catalog_model_id = catModelId
    if (activeProfile) {
      if (rtspPort !== oldRtspPort) payload.rtsp_port = Number(rtspPort) || activeProfile.rtsp_default_port || 554
      if (streamChannel !== oldStreamCh) payload.stream_channel = Number(streamChannel) || activeProfile.default_channel || 1
      if (catVendorId !== oldCatVendor || catModelId !== oldCatModel) {
        payload.ssh_port = activeProfile.supports_ssh ? activeProfile.ssh_port : 0
        payload.web_port = activeProfile.supports_web ? activeProfile.web_port : 0
        payload.web_protocol = activeProfile.supports_web ? activeProfile.web_protocol : ''
        payload.web_path = activeProfile.supports_web ? activeProfile.web_path : ''
      }
    }

    // Проверяем основную группу только после загрузки состава групп, иначе
    // пустой selectedGroupIds во время загрузки ошибочно сбросил бы настройку.
    if (groupsLoaded) {
      const effectivePrimaryGroupId = selectedGroupIds.includes(primaryGroupId) ? primaryGroupId : ''
      if (effectivePrimaryGroupId !== (camera.primary_group_id || '')) {
        payload.primary_group_id = effectivePrimaryGroupId
      }
    }

    const fieldsChanged = Object.keys(payload).length > 0 || ptzChanged
    const groupsChanged =
      groupsLoaded &&
      (selectedGroupIds.length !== initialGroupIds.length ||
        selectedGroupIds.some((id) => !initialGroupIds.includes(id)))

    if (!fieldsChanged && !groupsChanged) {
      setSaving(false)
      onClose()
      return
    }

    try {
      if (fieldsChanged) {
        await camerasAPI.update(camera.id, ptzChanged ? { ...payload, ptz } : payload)
      }
      if (groupsChanged) {
        await cameraGroupsAPI.setCameraGroups(camera.id, selectedGroupIds)
      }
      onSaved()
      onClose()
    } catch (e: any) {
      setError(e?.response?.data?.error || t('editCameraModal.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 640 }}>
        <div className="modal-header">
          <h2 style={{ fontSize: 18 }}>{t('editCameraModal.title')}</h2>
          <button className="btn btn-outline btn-sm" onClick={onClose} aria-label={t('editCameraModal.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ maxHeight: '65vh', overflowY: 'auto' }}>
          <Field label={t('editCameraModal.name')}>
            <input className="input" value={form.name} onChange={set('name')} />
          </Field>

          <div className="grid grid-2" style={{ gap: 12 }}>
            <Field label={t('editCameraModal.ip')}>
              <input className="input" value={form.ip} onChange={set('ip')} placeholder="192.168.1.10" />
            </Field>
            <Field label={t('editCameraModal.wireguardIp')}>
              <input className="input" value={form.wg_ip} onChange={set('wg_ip')} placeholder="10.99.0.2" />
            </Field>
          </div>

          {/* Номер канала задаёт адрес потока для внешних систем.
              Смещение на минус один: канал 1 → cameras/0. */}
          <Field label={t('editCameraModal.channelNumber')}>
            <input
              className="input"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              placeholder="1"
              inputMode="numeric"
            />
            {channel.trim() !== '' && Number(channel) >= 1 && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
                {t('editCameraModal.streamUrls')}
                <div style={{ fontFamily: 'monospace', marginTop: 4, wordBreak: 'break-all' }}>
                  {t('editCameraModal.streamUrlMain', { n: Number(channel) - 1 })}
                </div>
                <div style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
                  {t('editCameraModal.streamUrlSub', { n: Number(channel) - 1 })}
                </div>
              </div>
            )}
            {channel.trim() === '' && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
                {t('editCameraModal.noChannelHint')}
              </div>
            )}
          </Field>

          <div className="grid grid-2" style={{ gap: 12 }}>
            <Field label={t('editCameraModal.mac')}>
              <input className="input" value={form.mac} onChange={set('mac')} placeholder="aa:bb:cc:dd:ee:ff" />
            </Field>
            <Field label={t('editCameraModal.firmware')}>
              <input className="input" value={form.firmware} onChange={set('firmware')} />
            </Field>
          </div>

          <Field label={t('editCameraModal.timezone')}>
            <select
              className="input"
              style={{ marginBottom: 0 }}
              value={form.timezone}
              onChange={(e) => setForm(prev => ({ ...prev, timezone: e.target.value }))}
            >
              <option value="">{t('editCameraModal.timezoneDefault')}</option>
              {form.timezone && !CAMERA_TIMEZONES.some((z) => z.value === form.timezone) && (
                <option value={form.timezone}>{form.timezone}</option>
              )}
              {CAMERA_TIMEZONES.map((z) => (
                <option key={z.value} value={z.value}>
                  {z.offset} · {t(`cameraTimezones.${z.cityKey}`)} ({z.value})
                </option>
              ))}
            </select>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
              {t('editCameraModal.timezoneHint')}
            </div>
          </Field>

          <h3 style={{ fontSize: 14, margin: '16px 0 8px' }}>{t('editCameraModal.streams')}</h3>
          {catalogVendors.length > 0 && (
            <div
              style={{
                padding: 10,
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: 'var(--bg-secondary)',
                marginBottom: 12,
              }}
            >
              <div className="grid grid-2" style={{ gap: 10 }}>
                <Field label="Производитель">
                  <select
                    className="input"
                    style={{ marginBottom: 0 }}
                    value={catVendorId}
                    onChange={(e) => {
                      const nextId = e.target.value
                      setCatVendorId(nextId)
                      setCatModelId('')
                      const v = catalogVendors.find((item) => item.id === nextId)
                      if (v) {
                        setRtspPort(String(v.rtsp_default_port || 554))
                        setStreamChannel(String(v.default_channel || 1))
                      }
                    }}
                  >
                    <option value="">— Не выбран —</option>
                    {catalogVendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Модель">
                  <select
                    className="input"
                    style={{ marginBottom: 0 }}
                    value={catModelId}
                    disabled={!selectedCatVendor}
                    onChange={(e) => {
                      const nextId = e.target.value
                      setCatModelId(nextId)
                      const m = selectedCatVendor?.models?.find((item) => item.id === nextId)
                      const prof = getEffectiveProfile(selectedCatVendor, m)
                      if (prof) {
                        setRtspPort(String(prof.rtsp_default_port || 554))
                        setStreamChannel(String(prof.default_channel || 1))
                      }
                    }}
                  >
                    <option value="">— По умолчанию —</option>
                    {(selectedCatVendor?.models ?? []).map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </Field>
              </div>
              {activeProfile && (
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                  <div style={{ width: 96 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 3 }}>RTSP-порт</div>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={65535}
                      value={rtspPort}
                      onChange={(e) => setRtspPort(e.target.value)}
                      style={{ padding: '5px 8px', fontSize: 12 }}
                    />
                  </div>
                  <div style={{ width: 76 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 3 }}>Канал</div>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={streamChannel}
                      onChange={(e) => setStreamChannel(e.target.value)}
                      style={{ padding: '5px 8px', fontSize: 12 }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={applyTemplateToStreams}
                  >
                    Сформировать RTSP по шаблону
                  </button>
                </div>
              )}
            </div>
          )}
          <Field label={t('editCameraModal.mainStream')}>
            <input className="input" value={form.main_stream} onChange={setStream('main_stream')}
              placeholder="rtsp://192.168.1.10/stream=0" />
          </Field>
          <ProbeRow
            result={probe.main ?? null}
            busy={probing === 'main'}
            onProbe={() => runProbe('main')}
          />
          <Field label={t('editCameraModal.subStream')}>
            <input className="input" value={form.sub_stream} onChange={setStream('sub_stream')}
              placeholder="rtsp://192.168.1.10/stream=1" />
          </Field>
          <ProbeRow
            result={probe.sub ?? null}
            busy={probing === 'sub'}
            onProbe={() => runProbe('sub')}
          />
          <Field label="RTSP URL (fallback)">
            <input className="input" value={form.rtsp_url} onChange={set('rtsp_url')} />
          </Field>

          <h3 style={{ fontSize: 14, margin: '16px 0 8px' }}>{t('editCameraModal.credentials')}</h3>
          <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
            {t('editCameraModal.credentialsHint')}
          </p>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <Field label={t('editCameraModal.username')}>
              <input className="input" value={form.username} onChange={set('username')} autoComplete="off" />
            </Field>
            <Field label={t('editCameraModal.password')}>
              <input
                className="input"
                type="password"
                value={form.password}
                onChange={set('password')}
                placeholder={hasSavedPassword ? '*****' : ''}
                autoComplete="new-password"
              />
            </Field>
          </div>

          <h3 style={{ fontSize: 14, margin: '16px 0 6px' }}>{t('editCameraModal.groups')}</h3>
          <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
            {t('editCameraModal.groupsHint')}
          </p>
          {groupsLoaded && allGroups.length === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
              {t('editCameraModal.noGroupsHint')}
            </p>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
              {allGroups.map((g) => {
                const checked = selectedGroupIds.includes(g.id)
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
                      border: `1px solid ${checked ? 'var(--accent)' : 'var(--border)'}`,
                      background: checked ? 'rgba(91, 127, 255, 0.16)' : 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      marginBottom: 0,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleGroup(g.id)}
                      style={{ width: 'auto', marginBottom: 0 }}
                    />
                    <span>{g.name}</span>
                  </label>
                )
              })}
            </div>
          )}
          {groupsLoaded && selectedGroupIds.length > 0 && (
            <Field label={t('editCameraModal.primaryGroup')}>
              <select
                className="input"
                style={{ marginBottom: 0 }}
                value={selectedGroupIds.includes(primaryGroupId) ? primaryGroupId : ''}
                onChange={(e) => setPrimaryGroupId(e.target.value)}
              >
                <option value="">{t('editCameraModal.primaryGroupAuto')}</option>
                {allGroups
                  .filter((g) => selectedGroupIds.includes(g.id))
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </select>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                {t('editCameraModal.primaryGroupHint')}
              </div>
            </Field>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={ptz}
              onChange={e => setPtz(e.target.checked)}
              style={{ width: 'auto', marginBottom: 0 }}
            />
            <span style={{ fontSize: 13 }}>
              {t('editCameraModal.ptz')}
            </span>
          </label>

          {error && (
            <div style={{
              marginTop: 12, padding: '8px 12px', borderRadius: 6, fontSize: 13,
              background: 'rgba(255,59,92,0.1)', color: 'var(--danger)',
            }}>
              {error}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-outline btn-sm" onClick={onClose} disabled={saving}>
            {t('editCameraModal.cancel')}
          </button>
          <button className="btn btn-primary btn-sm" onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
            {saving ? t('editCameraModal.saving') : t('editCameraModal.save')}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'block', marginBottom: 10 }}>
      <span style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
        {label}
      </span>
      {children}
    </label>
  )
}

/**
 * Извлекает хост из RTSP-адреса: «rtsp://user:pass@192.168.1.10:554/stream=0»
 * → «192.168.1.10». Возвращает пустую строку, если хост не распознан
 * (например, пользователь ещё не закончил ввод).
 */
function extractHost(url: string): string {
  const m = url.match(/^rtsps?:\/\/(?:[^@\/]*@)?([^:\/?#]+)/i)
  if (!m) return ''
  const host = m[1]
  // Принимаем только IP: имена хостов в это поле не подходят.
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? host : ''
}

/**
 * Кнопка проверки потока и её результат.
 *
 * Нужна, чтобы оператор убедился в правильности адреса и пароля ДО сохранения:
 * иначе камера сохранится «офлайн», и причину придётся искать в логах.
 */
function ProbeRow({
  result, busy, onProbe,
}: {
  result: StreamProbeResult | null
  busy: boolean
  onProbe: () => void
}) {
  const { t } = useTranslation()
  // Разбор кода общий со сканером сети: одна и та же проверка должна
  // называться одинаково в обоих окнах.
  const text = result ? streamProbeText(result) : null

  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 10, marginTop: -4 }}>
      <button
        className="btn btn-outline btn-sm"
        onClick={onProbe}
        disabled={busy}
        style={{ padding: '4px 10px', fontSize: 12, flexShrink: 0 }}
        type="button"
      >
        {busy ? <Loader2 size={13} className="spin" /> : <PlugZap size={13} />}
        {busy ? t('editCameraModal.checking') : t('editCameraModal.check')}
      </button>

      {result && text && (
        <span style={{
          display: 'flex', alignItems: 'center', gap: 5, fontSize: 12,
          color: result.ok ? 'var(--success)' : 'var(--danger)',
          lineHeight: 1.4, paddingTop: 3,
        }}>
          {result.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
          {t(text.key, text.params)}
        </span>
      )}
    </div>
  )
}
