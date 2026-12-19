import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Calendar, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import type { CalendarDay } from '../api/client'

export interface TimelineDatePickerProps {
  /** Выбранная дата в формате YYYY-MM-DD (пояс камеры/сервера). */
  value: string
  /** Сегодняшняя дата YYYY-MM-DD в том же поясе. */
  today: string
  /** Данные календаря по датам YYYY-MM-DD из /api/v1/recordings/calendar. */
  days: Record<string, CalendarDay>
  loading?: boolean
  onChange: (date: string) => void
  onMonthChange: (year: number, month: number) => void
}

function parseIsoDate(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split('-').map(Number)
  return {
    year: Number.isFinite(y) && y > 0 ? y : new Date().getUTCFullYear(),
    month: Number.isFinite(m) && m >= 1 && m <= 12 ? m : new Date().getUTCMonth() + 1,
    day: Number.isFinite(d) && d >= 1 && d <= 31 ? d : 1,
  }
}

function formatIso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function formatDisplayDate(dateStr: string): string {
  const { year, month, day } = parseIsoDate(dateStr)
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`
}

function formatDurationCompact(seconds: number): string {
  const totalSec = Math.max(0, Math.round(seconds))
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  if (hours > 0) return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`
  const secs = totalSec % 60
  if (mins > 0) return `00:${String(mins).padStart(2, '0')}`
  return `00:00:${String(secs).padStart(2, '0')}`
}

/**
 * Компактный тёмный календарь для шкалы единого плеера.
 *
 * В отличие от нативного <input type="date">, умеет подсвечивать реальные дни,
 * за которые на сервере есть записи (count > 0), и показывать количество
 * фрагментов с длительностью в подсказке. Открывается вверх, так как шкала
 * находится в нижней части видеоплеера.
 */
export default function TimelineDatePicker({
  value,
  today,
  days,
  loading = false,
  onChange,
  onMonthChange,
}: TimelineDatePickerProps) {
  const { t, i18n } = useTranslation()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)

  const initial = parseIsoDate(value)
  const [viewYear, setViewYear] = useState(initial.year)
  const [viewMonth, setViewMonth] = useState(initial.month)

  const todayParsed = parseIsoDate(today)
  const isCurrentOrFutureMonth =
    viewYear > todayParsed.year || (viewYear === todayParsed.year && viewMonth >= todayParsed.month)

  const onMonthChangeRef = useRef(onMonthChange)
  onMonthChangeRef.current = onMonthChange

  // При открытии синхронизируем месяц с текущей выбранной датой и
  // запрашиваем актуальные данные о наличии архива за этот месяц.
  // Колбэк держим в ref, чтобы перерисовки родителя не сбрасывали
  // перелистанный пользователем месяц и не вызывали повторных запросов.
  useEffect(() => {
    if (!open) return
    const parsed = parseIsoDate(value)
    setViewYear(parsed.year)
    setViewMonth(parsed.month)
    onMonthChangeRef.current(parsed.year, parsed.month)
  }, [open, value])

  useEffect(() => {
    if (!open) return
    const handleMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const shiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(viewYear, viewMonth - 1 + delta, 1))
    const nextYear = dt.getUTCFullYear()
    const nextMonth = dt.getUTCMonth() + 1
    setViewYear(nextYear)
    setViewMonth(nextMonth)
    onMonthChange(nextYear, nextMonth)
  }

  const locale = i18n.language || 'ru'

  const monthLabel = useMemo(() => {
    const raw = new Intl.DateTimeFormat(locale, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(viewYear, viewMonth - 1, 1)))
    return raw.charAt(0).toUpperCase() + raw.slice(1)
  }, [locale, viewYear, viewMonth])

  const weekdayLabels = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
    // 2024-01-01 — понедельник: строим подписи в привычном порядке Пн–Вс.
    return Array.from({ length: 7 }, (_, i) => {
      const label = fmt.format(new Date(Date.UTC(2024, 0, 1 + i)))
      return label.replace(/\.$/, '').slice(0, 2)
    })
  }, [locale])

  const cells = useMemo(() => {
    const first = new Date(Date.UTC(viewYear, viewMonth - 1, 1))
    // getUTCDay(): Вс=0, Пн=1 -> сдвигаем так, чтобы Пн=0, Вс=6.
    const leadingBlanks = (first.getUTCDay() + 6) % 7
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate()

    const list: Array<{ key: string; day: number | null; iso: string }> = []
    for (let i = 0; i < leadingBlanks; i++) {
      list.push({ key: `blank-${i}`, day: null, iso: '' })
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = formatIso(viewYear, viewMonth, d)
      list.push({ key: iso, day: d, iso })
    }
    return list
  }, [viewYear, viewMonth])

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: open ? 'rgba(47,129,247,0.16)' : 'rgba(255,255,255,0.06)',
          border: `1px solid ${open ? 'rgba(47,129,247,0.6)' : 'rgba(255,255,255,0.12)'}`,
          borderRadius: 6,
          padding: '3px 9px',
          color: '#e6edf3',
          fontSize: 12,
          fontFamily: 'ui-monospace, monospace',
          cursor: 'pointer',
        }}
      >
        <Calendar size={12} style={{ color: '#2f81f7' }} />
        <span>{formatDisplayDate(value)}</span>
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 6px)',
            left: 0,
            width: 264,
            background: '#0d1117',
            border: '1px solid rgba(255,255,255,0.16)',
            borderRadius: 8,
            boxShadow: '0 12px 32px rgba(0,0,0,0.65)',
            padding: 10,
            zIndex: 50,
            color: '#e6edf3',
          }}
        >
          {/* Заголовок месяца */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 8,
            gap: 4,
          }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ padding: '2px 6px' }}
              onClick={() => shiftMonth(-1)}
              title={t('timelinePlayer.prevMonth')}
            >
              <ChevronLeft size={13} />
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
              <span>{monthLabel}</span>
              {loading && <Loader2 size={12} className="spin" style={{ color: '#8b949e' }} />}
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ padding: '2px 6px' }}
              onClick={() => shiftMonth(1)}
              disabled={isCurrentOrFutureMonth}
              title={t('timelinePlayer.nextMonth')}
            >
              <ChevronRight size={13} />
            </button>
          </div>

          {/* Дни недели */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
            gap: 2,
            marginBottom: 4,
            textAlign: 'center',
            fontSize: 10,
            color: '#8b949e',
            textTransform: 'uppercase',
          }}>
            {weekdayLabels.map((w, idx) => (
              <div key={idx}>{w}</div>
            ))}
          </div>

          {/* Сетка чисел месяца */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
            gap: 3,
          }}>
            {cells.map((cell) => {
              if (cell.day === null) {
                return <div key={cell.key} />
              }
              const info = days[cell.iso]
              const hasArchive = Boolean(info && info.count > 0)
              const hasEventsOnly = Boolean(!hasArchive && info && (info.events ?? 0) > 0)
              const isFuture = cell.iso > today
              const isSelected = cell.iso === value
              const isToday = cell.iso === today

              let background = 'transparent'
              let border = '1px solid transparent'
              let color = '#6e7681'

              if (hasArchive) {
                background = isSelected ? '#2f81f7' : 'rgba(47, 129, 247, 0.22)'
                border = isSelected ? '1px solid #58a6ff' : '1px solid rgba(47, 129, 247, 0.45)'
                color = '#f0f6fc'
              } else if (isSelected) {
                background = 'rgba(255,255,255,0.12)'
                border = '1px solid rgba(255,255,255,0.45)'
                color = '#f0f6fc'
              } else if (isToday) {
                border = '1px solid rgba(255,255,255,0.28)'
                color = '#c9d1d9'
              } else if (hasEventsOnly) {
                color = '#c9d1d9'
              }

              const title = isFuture
                ? undefined
                : hasArchive
                  ? t('timelinePlayer.calendarDayTooltip', {
                      count: info.count,
                      duration: formatDurationCompact(info.duration),
                    })
                  : t('timelinePlayer.calendarNoArchive')

              return (
                <button
                  key={cell.key}
                  type="button"
                  disabled={isFuture}
                  title={title}
                  onClick={() => {
                    onChange(cell.iso)
                    setOpen(false)
                  }}
                  style={{
                    position: 'relative',
                    height: 30,
                    padding: 0,
                    borderRadius: 5,
                    border,
                    background,
                    color,
                    fontSize: 12,
                    fontWeight: hasArchive || isSelected ? 600 : 400,
                    cursor: isFuture ? 'default' : 'pointer',
                    opacity: isFuture ? 0.28 : 1,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <span style={{ lineHeight: 1 }}>{cell.day}</span>
                  {(hasArchive || hasEventsOnly) && (
                    <span
                      style={{
                        width: 4,
                        height: 4,
                        borderRadius: '50%',
                        marginTop: 2,
                        background: hasArchive
                          ? (isSelected ? '#fff' : '#58a6ff')
                          : '#ff9f0a',
                      }}
                    />
                  )}
                </button>
              )
            })}
          </div>

          {/* Подпись и быстрый возврат на сегодня */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 8,
            paddingTop: 7,
            borderTop: '1px solid rgba(255,255,255,0.08)',
            fontSize: 11,
            color: '#8b949e',
          }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#58a6ff' }} />
              {t('timelinePlayer.calendarHasArchive')}
            </span>
            {value !== today && (
              <button
                type="button"
                onClick={() => {
                  onChange(today)
                  setOpen(false)
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#58a6ff',
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                {t('timelinePlayer.calendarToday')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
