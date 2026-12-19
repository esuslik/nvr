import { useTranslation } from 'react-i18next'

export interface PermissionSection {
  key: string
  perms: string[]
}

interface PermissionCardsGridProps {
  sections: PermissionSection[]
  permissions: Record<string, boolean>
  readOnly?: boolean
  onToggle?: (perm: string) => void
}

/**
 * Сетка карточек прав по разделам — общая для формы пользователя,
 * предпросмотра прав, унаследованных из групп, и формы редактирования роли.
 */
export default function PermissionCardsGrid({
  sections,
  permissions,
  readOnly = false,
  onToggle,
}: PermissionCardsGridProps) {
  const { t } = useTranslation()

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(min(280px, 100%), 1fr))',
        gap: 10,
      }}
    >
      {sections.map((section) => (
        <div
          key={section.key}
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            border: '1px solid var(--border)',
            background: 'var(--bg-secondary)',
          }}
        >
          <div
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--text-secondary)',
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              marginBottom: 8,
              paddingBottom: 5,
              borderBottom: '1px solid var(--border)',
            }}
          >
            {t(`permGroup.${section.key}`, section.key)}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {section.perms.map((perm) => (
              <label
                key={perm}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  margin: 0,
                  fontSize: 13,
                  lineHeight: 1.35,
                  color: 'var(--text-primary)',
                  cursor: readOnly ? 'default' : 'pointer',
                  opacity: readOnly && !permissions[perm] ? 0.5 : 1,
                }}
              >
                <input
                  type="checkbox"
                  checked={permissions[perm] === true}
                  disabled={readOnly}
                  onChange={() => onToggle?.(perm)}
                  style={{ marginTop: 2 }}
                />
                <span>{t(`perm.${perm}`, perm)}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
