import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderCog, Pencil, Plus, Save, Trash2, X } from 'lucide-react'
import { cameraGroupsAPI, type Camera, type CameraGroup } from '../api/client'
import { useToast } from '../context/ToastContext'

interface CameraGroupsModalProps {
  groups: CameraGroup[]
  cameras: Camera[]
  onClose: () => void
  onChanged: () => void
}

/**
 * Модальное окно управления группами камер: создание, редактирование состава
 * и удаление. Работает поверх тех же групп, что и матрица прав доступа.
 */
export default function CameraGroupsModal({
  groups,
  cameras,
  onClose,
  onChanged,
}: CameraGroupsModalProps) {
  const { t } = useTranslation()
  const toast = useToast()

  // null означает создание новой группы, UUID — редактирование выбранной.
  const [editingId, setEditingId] = useState<string | null>(() => groups[0]?.id ?? null)
  const [name, setName] = useState(() => groups[0]?.name ?? '')
  const [note, setNote] = useState(() => groups[0]?.note ?? '')
  const [cameraIds, setCameraIds] = useState<string[]>(() => groups[0]?.camera_ids ?? [])
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const startCreate = () => {
    setEditingId(null)
    setName('')
    setNote('')
    setCameraIds([])
    setError('')
  }

  const startEdit = (group: CameraGroup) => {
    setEditingId(group.id)
    setName(group.name)
    setNote(group.note || '')
    setCameraIds(group.camera_ids ? [...group.camera_ids] : [])
    setError('')
  }

  // Если редактируемую группу удалили или список обновился извне,
  // синхронизируем форму, чтобы не сохранять устаревший идентификатор.
  useEffect(() => {
    if (!editingId) return
    const current = groups.find((g) => g.id === editingId)
    if (!current) {
      startCreate()
    }
  }, [groups, editingId])

  const toggleCamera = (cameraId: string) => {
    setCameraIds((prev) =>
      prev.includes(cameraId)
        ? prev.filter((id) => id !== cameraId)
        : [...prev, cameraId],
    )
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError(t('camerasPage.groupNameRequired'))
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload = {
        name: trimmed,
        note: note.trim(),
        camera_ids: cameraIds,
      }
      const res = editingId
        ? await cameraGroupsAPI.update(editingId, payload)
        : await cameraGroupsAPI.create(payload)
      const saved = res.data
      toast.success(t('camerasPage.groupSaved'))
      if (saved?.id) {
        setEditingId(saved.id)
        setName(saved.name)
        setNote(saved.note || '')
        setCameraIds(saved.camera_ids ?? [])
      }
      onChanged()
    } catch (err: any) {
      const msg = err?.response?.data?.error || t('camerasPage.groupSaveFailed')
      setError(msg)
      toast.error(msg)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (e: React.MouseEvent, group: CameraGroup) => {
    e.stopPropagation()
    if (!confirm(t('camerasPage.groupDeleteConfirm', { name: group.name }))) return
    setDeletingId(group.id)
    setError('')
    try {
      await cameraGroupsAPI.remove(group.id)
      toast.success(t('camerasPage.groupDeleted'))
      if (editingId === group.id) {
        startCreate()
      }
      onChanged()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || t('camerasPage.groupDeleteFailed'))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 760, width: '95%' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
            <FolderCog size={20} style={{ color: 'var(--accent)' }} />
            {t('camerasPage.groupsModalTitle')}
          </h2>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label={t('common.close')}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(210px, 1fr) minmax(280px, 1.45fr)',
          gap: 16,
          alignItems: 'start',
        }}>
          {/* Список существующих групп */}
          <div style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 10,
            background: 'var(--bg-secondary)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}>
            <button
              type="button"
              className={`btn btn-sm ${editingId === null ? 'btn-primary' : 'btn-outline'}`}
              onClick={startCreate}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              <Plus size={14} />
              {t('camerasPage.groupNew')}
            </button>

            {groups.length === 0 ? (
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0', lineHeight: 1.45 }}>
                {t('camerasPage.groupEmpty')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 360, overflowY: 'auto' }}>
                {groups.map((group) => {
                  const active = editingId === group.id
                  return (
                    <div
                      key={group.id}
                      onClick={() => startEdit(group)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 6,
                        cursor: 'pointer',
                        border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                        background: active ? 'rgba(91, 127, 255, 0.14)' : 'var(--bg-card)',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 13,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                        }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {group.name}
                          </span>
                          <span style={{
                            fontSize: 11,
                            fontWeight: 500,
                            padding: '1px 6px',
                            borderRadius: 10,
                            background: 'var(--bg-secondary)',
                            color: 'var(--text-secondary)',
                            flexShrink: 0,
                          }}>
                            {group.camera_ids?.length ?? 0}
                          </span>
                        </div>
                        {group.note && (
                          <div style={{
                            fontSize: 11,
                            color: 'var(--text-secondary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            marginTop: 2,
                          }}>
                            {group.note}
                          </div>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn-icon"
                          title={t('camerasPage.groupEdit')}
                          onClick={(e) => {
                            e.stopPropagation()
                            startEdit(group)
                          }}
                          style={{ padding: 4 }}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn-icon"
                          disabled={deletingId === group.id}
                          onClick={(e) => handleDelete(e, group)}
                          style={{ padding: 4, color: 'var(--danger)' }}
                          title={t('camerasPage.deleteHint')}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Форма создания или изменения выбранной группы */}
          <form onSubmit={handleSave} style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 14,
            background: 'var(--bg-card)',
          }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10 }}>
              {editingId ? t('camerasPage.groupEdit') : t('camerasPage.groupNew')}
            </div>

            <label>{t('camerasPage.groupName')}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('camerasPage.groupNamePlaceholder')}
              maxLength={120}
            />

            <label>{t('camerasPage.groupNote')}</label>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('camerasPage.groupNotePlaceholder')}
              maxLength={240}
            />

            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 6,
            }}>
              <label style={{ margin: 0 }}>{t('camerasPage.groupCameras')}</label>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {cameraIds.length} / {cameras.length}
              </span>
            </div>

            <div style={{
              border: '1px solid var(--border)',
              borderRadius: 6,
              background: 'var(--bg-secondary)',
              maxHeight: 220,
              overflowY: 'auto',
              padding: 6,
              marginBottom: 12,
            }}>
              {cameras.length === 0 ? (
                <div style={{ padding: 10, fontSize: 12, color: 'var(--text-secondary)' }}>
                  {t('camerasPage.emptyTitle')}
                </div>
              ) : (
                cameras.map((cam) => {
                  const checked = cameraIds.includes(cam.id)
                  return (
                    <label
                      key={cam.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '6px 8px',
                        margin: 0,
                        borderRadius: 4,
                        cursor: 'pointer',
                        fontSize: 13,
                        color: 'var(--text-primary)',
                        background: checked ? 'rgba(91, 127, 255, 0.14)' : 'transparent',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCamera(cam.id)}
                          style={{ width: 'auto', margin: 0 }}
                        />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {cam.name}
                        </span>
                      </span>
                      {cam.ip && (
                        <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontFamily: 'monospace', flexShrink: 0 }}>
                          {cam.ip}
                        </span>
                      )}
                    </label>
                  )
                })
              )}
            </div>

            {error && (
              <p style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 10 }}>
                {error}
              </p>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              {editingId && (
                <button type="button" className="btn btn-outline btn-sm" onClick={startCreate}>
                  {t('camerasPage.groupCancel')}
                </button>
              )}
              <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                <Save size={14} />
                {saving ? t('camerasPage.groupSaving') : t('camerasPage.groupSave')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
