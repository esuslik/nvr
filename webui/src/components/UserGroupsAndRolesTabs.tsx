import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import {
  usersAPI,
  type RoleDefinition,
  type UserAccount,
  type UserGroup,
} from '../api/client'
import { useToast } from '../context/ToastContext'
import PermissionCardsGrid, { type PermissionSection } from './PermissionCardsGrid'

interface GroupFormState {
  id: string | null
  name: string
  description: string
  roleSlugs: string[]
  userIds: string[]
}

interface RoleFormState {
  isNew: boolean
  isSystem: boolean
  isAdmin: boolean
  slug: string
  name: string
  description: string
  permissions: Record<string, boolean>
}

interface UserGroupsTabProps {
  groups: UserGroup[]
  roles: RoleDefinition[]
  users: UserAccount[]
  roleLabel: (slug: string) => string
  onChanged: () => Promise<void>
}

/**
 * Вкладка управления группами пользователей: создание, правка, назначение
 * ролей группе и выбор участников.
 */
export function UserGroupsTab({
  groups,
  roles,
  users,
  roleLabel,
  onChanged,
}: UserGroupsTabProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const [form, setForm] = useState<GroupFormState | null>(null)
  const [saving, setSaving] = useState(false)
  const [memberSearch, setMemberSearch] = useState('')

  const userMap = useMemo(() => {
    const m = new Map<string, UserAccount>()
    for (const u of users) m.set(u.id, u)
    return m
  }, [users])

  const filteredUsers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase()
    if (!q) return users
    return users.filter((u) => u.username.toLowerCase().includes(q))
  }, [users, memberSearch])

  const openCreate = () => {
    setMemberSearch('')
    setForm({ id: null, name: '', description: '', roleSlugs: [], userIds: [] })
  }

  const openEdit = (g: UserGroup) => {
    setMemberSearch('')
    setForm({
      id: g.id,
      name: g.name,
      description: g.description || '',
      roleSlugs: [...(g.role_slugs ?? [])],
      userIds: [...(g.user_ids ?? [])],
    })
  }

  const toggleRole = (slug: string) => {
    if (!form) return
    setForm({
      ...form,
      roleSlugs: form.roleSlugs.includes(slug)
        ? form.roleSlugs.filter((s) => s !== slug)
        : [...form.roleSlugs, slug],
    })
  }

  const toggleUser = (uid: string) => {
    if (!form) return
    setForm({
      ...form,
      userIds: form.userIds.includes(uid)
        ? form.userIds.filter((id) => id !== uid)
        : [...form.userIds, uid],
    })
  }

  const save = async () => {
    if (!form) return
    setSaving(true)
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        role_slugs: form.roleSlugs,
        user_ids: form.userIds,
      }
      if (form.id) {
        await usersAPI.updateGroup(form.id, payload)
      } else {
        await usersAPI.createGroup(payload)
      }
      toast.success(t('usersPage.groupSaved'))
      setForm(null)
      await onChanged()
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('usersPage.groupSaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (g: UserGroup) => {
    if (!window.confirm(t('usersPage.confirmDeleteGroup', { name: g.name }))) return
    try {
      await usersAPI.deleteGroup(g.id)
      toast.success(t('usersPage.groupDeleted'))
      await onChanged()
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('usersPage.groupDeleteFailed'))
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <button className="btn btn-primary" onClick={openCreate}>
          {t('usersPage.addGroup')}
        </button>
      </div>

      <div className="card" style={{ overflowX: 'auto' }}>
        {groups.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
            {t('usersPage.groupEmpty')}
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 680 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--text-muted, #888)' }}>
                <th style={{ padding: '10px 12px' }}>{t('usersPage.groupName')}</th>
                <th style={{ padding: '10px 12px' }}>{t('usersPage.groupRoles')}</th>
                <th style={{ padding: '10px 12px' }}>{t('usersPage.groupMembers')}</th>
                <th style={{ padding: '10px 12px' }}>{t('usersPage.permissions')}</th>
                <th style={{ padding: '10px 12px', width: 180 }} />
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const memberNames = (g.user_ids ?? [])
                  .map((id) => userMap.get(id)?.username)
                  .filter(Boolean) as string[]
                return (
                  <tr key={g.id} style={{ borderTop: '1px solid var(--border, #333)' }}>
                    <td style={{ padding: '10px 12px' }}>
                      <div style={{ fontWeight: 600 }}>{g.name}</div>
                      {g.description && (
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                          {g.description}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      {(g.role_slugs ?? []).length === 0 ? (
                        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {t('usersPage.groupNoRoles')}
                        </span>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {g.role_slugs.map((slug) => (
                            <span key={slug} className="badge">
                              {roleLabel(slug)}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <div style={{ fontSize: 13 }}>
                        {t('usersPage.groupMembersCount', { count: g.member_count })}
                      </div>
                      {memberNames.length > 0 && (
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                          {memberNames.slice(0, 4).join(', ')}
                          {memberNames.length > 4 ? ` +${memberNames.length - 4}` : ''}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted, #888)' }}>
                      {g.has_admin_role
                        ? t('usersPage.allPermissions')
                        : t('usersPage.permissionCount', { count: (g.effective_permissions ?? []).length })}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button
                        className="btn btn-outline btn-sm"
                        style={{ marginRight: 8 }}
                        onClick={() => openEdit(g)}
                      >
                        {t('usersPage.edit')}
                      </button>
                      <button className="btn btn-outline btn-sm" onClick={() => void remove(g)}>
                        {t('usersPage.delete')}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {form && (
        <div className="modal-overlay" onClick={() => setForm(null)}>
          <div
            className="modal"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 640,
              width: '100%',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              padding: 24,
            }}
          >
            <div className="modal-header" style={{ marginBottom: 16, paddingBottom: 12, flexShrink: 0 }}>
              <h2 style={{ fontSize: 18 }}>
                {form.id ? t('usersPage.editGroup') : t('usersPage.createGroup')}
              </h2>
              <button type="button" className="btn-icon" onClick={() => setForm(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ overflowY: 'auto', flex: 1, minHeight: 0, paddingRight: 4 }}>
              <label style={{ display: 'block', marginBottom: 12 }}>
                <div style={{ marginBottom: 6 }}>{t('usersPage.groupName')}</div>
                <input
                  className="input"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={t('usersPage.groupNamePlaceholder')}
                />
              </label>

              <label style={{ display: 'block', marginBottom: 16 }}>
                <div style={{ marginBottom: 6 }}>{t('usersPage.groupDescription')}</div>
                <input
                  className="input"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder={t('usersPage.groupDescriptionPlaceholder')}
                />
              </label>

              <div style={{ marginBottom: 16 }}>
                <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 600 }}>
                  {t('usersPage.groupRoles')}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {roles.map((r) => {
                    const checked = form.roleSlugs.includes(r.slug)
                    const count = Object.values(r.permissions ?? {}).filter(Boolean).length
                    return (
                      <label
                        key={r.slug}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 8,
                          margin: 0,
                          padding: '6px 10px',
                          borderRadius: 8,
                          border: `1px solid ${checked ? 'var(--accent)' : 'var(--border)'}`,
                          background: checked ? 'rgba(91, 127, 255, 0.14)' : 'var(--bg-secondary)',
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                          fontSize: 13,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRole(r.slug)}
                        />
                        <span>{roleLabel(r.slug)}</span>
                        <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                          {r.is_admin ? t('usersPage.allPermissions') : count}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>

              <div>
                <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 600 }}>
                  {t('usersPage.groupMembers')}
                </div>
                <input
                  className="input"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder={t('usersPage.memberSearch')}
                  style={{ marginBottom: 8 }}
                />
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(min(180px, 100%), 1fr))',
                    gap: 6,
                    maxHeight: 220,
                    overflowY: 'auto',
                    padding: 4,
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    background: 'var(--bg-primary)',
                  }}
                >
                  {filteredUsers.map((u) => {
                    const checked = form.userIds.includes(u.id)
                    return (
                      <label
                        key={u.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          margin: 0,
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: `1px solid ${checked ? 'var(--accent)' : 'transparent'}`,
                          background: checked ? 'rgba(91, 127, 255, 0.14)' : 'var(--bg-secondary)',
                          cursor: 'pointer',
                          fontSize: 13,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleUser(u.id)}
                        />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {u.username}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>
            </div>

            <div className="modal-footer" style={{ marginTop: 16, paddingTop: 12, flexShrink: 0 }}>
              <button className="btn btn-outline" onClick={() => setForm(null)} disabled={saving}>
                {t('usersPage.cancel')}
              </button>
              <button
                className="btn btn-primary"
                onClick={() => void save()}
                disabled={saving || !form.name.trim()}
              >
                {saving ? t('usersPage.saving') : t('usersPage.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

interface RolesTabProps {
  roles: RoleDefinition[]
  sections: PermissionSection[]
  onChanged: () => Promise<void>
}

/**
 * Вкладка управления ролями: системные роли можно редактировать (кроме полного
 * доступа у admin), пользовательские — создавать, редактировать и удалять.
 */
export function RolesTab({ roles, sections, onChanged }: RolesTabProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const [form, setForm] = useState<RoleFormState | null>(null)
  const [saving, setSaving] = useState(false)

  const openCreate = () => {
    setForm({
      isNew: true,
      isSystem: false,
      isAdmin: false,
      slug: '',
      name: '',
      description: '',
      permissions: {},
    })
  }

  const openEdit = (r: RoleDefinition) => {
    setForm({
      isNew: false,
      isSystem: r.is_system,
      isAdmin: r.is_admin,
      slug: r.slug,
      name: r.name,
      description: r.description || '',
      permissions: { ...(r.permissions ?? {}) },
    })
  }

  const togglePerm = (perm: string) => {
    if (!form || form.isAdmin) return
    setForm({
      ...form,
      permissions: { ...form.permissions, [perm]: !form.permissions[perm] },
    })
  }

  const save = async () => {
    if (!form) return
    setSaving(true)
    try {
      if (form.isNew) {
        await usersAPI.createRole({
          slug: form.slug.trim().toLowerCase(),
          name: form.name.trim(),
          description: form.description.trim(),
          permissions: form.permissions,
        })
      } else {
        await usersAPI.updateRole(form.slug, {
          name: form.name.trim(),
          description: form.description.trim(),
          permissions: form.permissions,
        })
      }
      toast.success(t('usersPage.roleSaved'))
      setForm(null)
      await onChanged()
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('usersPage.roleSaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (r: RoleDefinition) => {
    if (!window.confirm(t('usersPage.confirmDeleteRole', { name: r.name }))) return
    try {
      await usersAPI.deleteRole(r.slug)
      toast.success(t('usersPage.roleDeleted'))
      await onChanged()
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('usersPage.roleDeleteFailed'))
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <button className="btn btn-primary" onClick={openCreate}>
          {t('usersPage.addRole')}
        </button>
      </div>

      <div className="card" style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 680 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--text-muted, #888)' }}>
              <th style={{ padding: '10px 12px' }}>{t('usersPage.roleName')}</th>
              <th style={{ padding: '10px 12px' }}>{t('usersPage.roleSlug')}</th>
              <th style={{ padding: '10px 12px' }}>{t('usersPage.permissions')}</th>
              <th style={{ padding: '10px 12px' }}>{t('usersPage.groupsLabel')}</th>
              <th style={{ padding: '10px 12px', width: 180 }} />
            </tr>
          </thead>
          <tbody>
            {roles.map((r) => {
              const permCount = Object.values(r.permissions ?? {}).filter(Boolean).length
              const inUse = r.user_count > 0 || r.group_count > 0
              const deleteDisabled = r.is_system || inUse
              const deleteTitle = r.is_system
                ? t('usersPage.roleDeleteBlockedSystem')
                : inUse
                  ? t('usersPage.roleDeleteBlockedInUse')
                  : undefined
              return (
                <tr key={r.slug} style={{ borderTop: '1px solid var(--border, #333)' }}>
                  <td style={{ padding: '10px 12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>{r.name}</span>
                      <span
                        className="badge"
                        style={{
                          fontSize: 10,
                          background: r.is_system
                            ? 'rgba(255,255,255,0.08)'
                            : 'rgba(91, 127, 255, 0.16)',
                          color: r.is_system ? 'var(--text-secondary)' : 'var(--accent)',
                        }}
                      >
                        {r.is_system ? t('usersPage.roleSystem') : t('usersPage.roleCustom')}
                      </span>
                    </div>
                    {r.description && (
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                        {r.description}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '10px 12px', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>
                    {r.slug}
                  </td>
                  <td style={{ padding: '10px 12px', color: 'var(--text-muted, #888)' }}>
                    {r.is_admin
                      ? t('usersPage.allPermissions')
                      : t('usersPage.permissionCount', { count: permCount })}
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 12, color: 'var(--text-secondary)' }}>
                    {t('usersPage.roleUsage', { groups: r.group_count, users: r.user_count })}
                  </td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button
                      className="btn btn-outline btn-sm"
                      style={{ marginRight: 8 }}
                      onClick={() => openEdit(r)}
                    >
                      {t('usersPage.edit')}
                    </button>
                    <button
                      className="btn btn-outline btn-sm"
                      disabled={deleteDisabled}
                      title={deleteTitle}
                      onClick={() => void remove(r)}
                    >
                      {t('usersPage.delete')}
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {form && (
        <div className="modal-overlay" onClick={() => setForm(null)}>
          <div
            className="modal"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 740,
              width: '100%',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              padding: 24,
            }}
          >
            <div className="modal-header" style={{ marginBottom: 16, paddingBottom: 12, flexShrink: 0 }}>
              <h2 style={{ fontSize: 18 }}>
                {form.isNew ? t('usersPage.createRole') : t('usersPage.editRole')}
              </h2>
              <button type="button" className="btn-icon" onClick={() => setForm(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ overflowY: 'auto', flex: 1, minHeight: 0, paddingRight: 4 }}>
              <div className="grid grid-2" style={{ gap: 12 }}>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 6 }}>{t('usersPage.roleName')}</div>
                  <input
                    className="input"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={t('usersPage.roleNamePlaceholder')}
                  />
                </label>
                <label style={{ margin: 0 }}>
                  <div style={{ marginBottom: 6 }}>{t('usersPage.roleSlug')}</div>
                  <input
                    className="input"
                    value={form.slug}
                    disabled={!form.isNew}
                    onChange={(e) =>
                      setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '') })
                    }
                    placeholder="shift_lead"
                    style={{ fontFamily: 'ui-monospace, monospace' }}
                  />
                </label>
              </div>
              {form.isNew && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                  {t('usersPage.roleSlugHint')}
                </div>
              )}

              <label style={{ display: 'block', marginTop: 12, marginBottom: 16 }}>
                <div style={{ marginBottom: 6 }}>{t('usersPage.roleDescription')}</div>
                <input
                  className="input"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder={t('usersPage.roleDescriptionPlaceholder')}
                />
              </label>

              <div style={{ opacity: form.isAdmin ? 0.55 : 1 }}>
                <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 600 }}>
                  {t('usersPage.permissions')}
                </div>
                {form.isAdmin ? (
                  <p style={{ color: 'var(--text-secondary)', fontSize: 13, margin: 0 }}>
                    {t('usersPage.adminNote')}
                  </p>
                ) : (
                  <PermissionCardsGrid
                    sections={sections}
                    permissions={form.permissions}
                    onToggle={togglePerm}
                  />
                )}
              </div>
            </div>

            <div className="modal-footer" style={{ marginTop: 16, paddingTop: 12, flexShrink: 0 }}>
              <button className="btn btn-outline" onClick={() => setForm(null)} disabled={saving}>
                {t('usersPage.cancel')}
              </button>
              <button
                className="btn btn-primary"
                onClick={() => void save()}
                disabled={saving || !form.name.trim() || (form.isNew && form.slug.trim().length < 2)}
              >
                {saving ? t('usersPage.saving') : t('usersPage.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
