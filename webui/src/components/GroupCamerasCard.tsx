import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Layers, Play, Search, WifiOff, X } from 'lucide-react'
import { cameraGroupsAPI, camerasAPI, type Camera, type CameraGroup } from '../api/client'
import CameraThumb from './CameraThumb'

interface GroupCamerasCardProps {
  currentCameraId: string
  primaryGroupId?: string
}

/**
 * Список остальных камер той же группы прямо на карточке камеры,
 * чтобы оператор мог переключаться между камерами объекта в один клик.
 *
 * По умолчанию показывается только одна группа — основная из настроек камеры,
 * а если она не задана или камера в ней не состоит, то первая группа.
 * Используются статичные дисковые превью (240px) без запуска видеопотоков,
 * поэтому даже большая группа не нагружает браузер и сервер.
 */
export default function GroupCamerasCard({ currentCameraId, primaryGroupId }: GroupCamerasCardProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()

  const [groups, setGroups] = useState<CameraGroup[]>([])
  const [cameras, setCameras] = useState<Camera[]>([])
  // Пустое значение означает «группа по умолчанию» (основная или первая).
  const [selectedGroupId, setSelectedGroupId] = useState<string>('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    // При переходе на другую камеру или смене её основной группы возвращаемся
    // к группе по умолчанию, а не сохраняем ручной выбор от прошлой камеры.
    setSelectedGroupId('')
    setSearch('')
  }, [currentCameraId, primaryGroupId])

  useEffect(() => {
    let cancelled = false

    Promise.all([
      cameraGroupsAPI.list().catch(() => ({ data: [] as CameraGroup[] })),
      camerasAPI.list().catch(() => ({ data: [] as Camera[] })),
    ]).then(([groupRes, camRes]) => {
      if (cancelled) return
      setGroups(groupRes.data || [])
      setCameras(camRes.data || [])
    })

    return () => {
      cancelled = true
    }
  }, [])

  // Группы, в которые входит текущая открытая камера.
  const myGroups = useMemo(
    () => groups.filter((g) => (g.camera_ids ?? []).includes(currentCameraId)),
    [groups, currentCameraId],
  )

  // Группа по умолчанию: явно выбранная основная (если камера в ней состоит),
  // иначе первая группа камеры.
  const defaultGroupId = useMemo(() => {
    if (primaryGroupId && myGroups.some((g) => g.id === primaryGroupId)) {
      return primaryGroupId
    }
    return myGroups[0]?.id ?? ''
  }, [myGroups, primaryGroupId])

  // Если выбранную группу убрали или текущая камера не состоит в ней,
  // возвращаемся к группе по умолчанию.
  const activeGroupId =
    selectedGroupId === 'all' || myGroups.some((g) => g.id === selectedGroupId)
      ? selectedGroupId
      : defaultGroupId

  // Камеры из выбранной группы (или из всех групп текущей камеры).
  const groupCameras = useMemo(() => {
    if (myGroups.length === 0) return []
    const allowedIds = new Set<string>()
    for (const g of myGroups) {
      if (activeGroupId !== 'all' && g.id !== activeGroupId) continue
      for (const cid of g.camera_ids ?? []) {
        allowedIds.add(cid)
      }
    }
    return cameras.filter((c) => allowedIds.has(c.id))
  }, [myGroups, activeGroupId, cameras])

  const filteredCameras = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return groupCameras
    return groupCameras.filter((c) => c.name.toLowerCase().includes(q))
  }, [groupCameras, search])

  // Скрываем карточку, если камера не входит ни в одну группу с другими
  // доступными оператору камерами — чтобы не загромождать боковую панель.
  const hasOtherCameras = useMemo(() => {
    if (myGroups.length === 0) return false
    const peers = new Set<string>()
    for (const g of myGroups) {
      for (const cid of g.camera_ids ?? []) {
        if (cid !== currentCameraId) peers.add(cid)
      }
    }
    return cameras.some((c) => peers.has(c.id))
  }, [myGroups, cameras, currentCameraId])

  if (!hasOtherCameras) return null

  const headerTitle =
    myGroups.length === 1
      ? myGroups[0].name
      : activeGroupId !== 'all'
        ? myGroups.find((g) => g.id === activeGroupId)?.name || t('cameraPage.groupCamerasTitle')
        : t('cameraPage.groupCamerasTitle')

  return (
    <div className="card" style={{ padding: 14 }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        marginBottom: 10,
      }}>
        <h3 style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          margin: 0,
          fontSize: 15,
          minWidth: 0,
        }}>
          <Layers size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {headerTitle}
          </span>
        </h3>
        <span style={{
          fontSize: 11,
          padding: '1px 7px',
          borderRadius: 10,
          background: 'var(--bg-secondary)',
          color: 'var(--text-secondary)',
          flexShrink: 0,
        }}>
          {groupCameras.length}
        </span>
      </div>

      {/* Если камера состоит сразу в нескольких группах, даём переключиться между ними */}
      {myGroups.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 8 }}>
          <button
            type="button"
            className={`btn btn-sm ${activeGroupId === 'all' ? 'btn-primary' : 'btn-outline'}`}
            style={{ padding: '2px 8px', fontSize: 11 }}
            onClick={() => setSelectedGroupId('all')}
          >
            {t('cameraPage.groupCamerasAll')}
          </button>
          {myGroups.map((g) => {
            const isPrimary = Boolean(primaryGroupId && g.id === primaryGroupId)
            return (
              <button
                key={g.id}
                type="button"
                className={`btn btn-sm ${activeGroupId === g.id ? 'btn-primary' : 'btn-outline'}`}
                style={{ padding: '2px 8px', fontSize: 11 }}
                title={isPrimary ? t('editCameraModal.primaryGroup') : undefined}
                onClick={() => setSelectedGroupId(g.id)}
              >
                {isPrimary ? `★ ${g.name}` : g.name}
              </button>
            )
          })}
        </div>
      )}

      {/* Поиск по названию камеры внутри группы */}
      <div style={{ position: 'relative', marginBottom: 8 }}>
        <Search
          size={13}
          style={{
            position: 'absolute',
            left: 9,
            top: '50%',
            transform: 'translateY(-50%)',
            color: 'var(--text-secondary)',
            pointerEvents: 'none',
          }}
        />
        <input
          type="text"
          className="input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('cameraPage.groupCamerasSearch')}
          style={{
            padding: '5px 26px 5px 28px',
            fontSize: 12,
          }}
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            style={{
              position: 'absolute',
              right: 6,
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
            <X size={13} />
          </button>
        )}
      </div>

      {/* Компактный список с превью и быстрым переходом */}
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        maxHeight: 420,
        overflowY: 'auto',
        paddingRight: 2,
      }}>
        {filteredCameras.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', textAlign: 'center', padding: '12px 4px' }}>
            {t('cameraPage.groupCamerasEmpty')}
          </div>
        ) : (
          filteredCameras.map((cam) => {
            const isCurrent = cam.id === currentCameraId
            const isDisabled = !cam.enabled
            const isOnline = !isDisabled && (cam.status === 'online' || cam.status === 'recording')

            return (
              <button
                key={cam.id}
                type="button"
                onClick={() => {
                  if (!isCurrent) navigate(`/cameras/${cam.id}`)
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  width: '100%',
                  padding: 6,
                  borderRadius: 8,
                  border: `1px solid ${isCurrent ? 'var(--accent)' : 'var(--border)'}`,
                  background: isCurrent ? 'rgba(91, 127, 255, 0.16)' : 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  textAlign: 'left',
                  cursor: isCurrent ? 'default' : 'pointer',
                  transition: 'border-color 0.15s, background 0.15s',
                }}
              >
                <div style={{
                  width: 76,
                  height: 43,
                  borderRadius: 5,
                  overflow: 'hidden',
                  background: '#000',
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                  {isOnline ? (
                    <CameraThumb id={cam.id} name={cam.name} thumbWidth={240} />
                  ) : (
                    <WifiOff size={14} style={{ color: 'var(--text-secondary)', opacity: 0.45 }} />
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: 13,
                    fontWeight: isCurrent ? 600 : 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}>
                    {cam.name}
                  </div>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 11,
                    color: isOnline ? 'var(--success)' : 'var(--text-secondary)',
                    marginTop: 2,
                  }}>
                    <span style={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      flexShrink: 0,
                      background: isOnline ? 'var(--success)' : 'var(--text-secondary)',
                    }} />
                    <span>{isDisabled ? t('cameraPage.disabled') : cam.status}</span>
                  </div>
                </div>

                {isCurrent && (
                  <Play size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} fill="currentColor" />
                )}
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
