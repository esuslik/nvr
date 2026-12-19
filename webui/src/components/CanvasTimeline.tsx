import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Loader2, ZoomIn, ZoomOut } from 'lucide-react'
import type { CalendarDay, TimelineItem } from '../api/client'
import TimelineDatePicker from './TimelineDatePicker'
import {
  dayBoundsInZone,
  formatClockInZone,
  formatZoneBadge,
  shiftDateIso,
  todayIsoInZone,
} from '../utils/cameraTimezone'

export interface TimelineDetectionAbsMark {
  startMs: number
  endMs: number
  kind: string
  count: number
}

export interface CanvasTimelineProps {
  /** Текущая опорная дата в формате YYYY-MM-DD (пояс камеры/сервера). */
  date: string
  /** Явный переход к дате (кнопки < / > или календарь). Сбрасывает окно на эти сутки. */
  onDateChange: (date: string) => void
  /** Сигнал принудительного позиционирования окна на указанную дату. */
  snapRequest?: { date: string; seq: number } | null
  /** Сообщает родителю текущий видимый диапазон [startMs, endMs], чтобы подгружать соседние дни при перетаскивании. */
  onVisibleRangeChange?: (startMs: number, endMs: number, userDriven: boolean) => void
  /** Часовой пояс IANA и смещение (сек), в которых рисуется шкала. */
  timeZone?: string
  tzOffsetSec?: number
  /** Архивные фрагменты всех подгруженных дней. */
  items: TimelineItem[]
  /** Отметки движения и нейросетевой детекции в абсолютных epoch ms. */
  detections: TimelineDetectionAbsMark[]
  /** Текущий режим плеера: живой поток или архив. */
  mode: 'live' | 'archive'
  /** Текущая позиция воспроизведения (epoch ms). */
  playheadMs: number
  loading?: boolean
  /** Дни месяца, по которым доступны записи (из /api/v1/recordings/calendar). */
  calendarDays?: Record<string, CalendarDay>
  calendarLoading?: boolean
  onCalendarMonthChange?: (year: number, month: number) => void
  onSeek: (targetMs: number) => void
  onLive: () => void
}

const DAY_MS = 24 * 60 * 60 * 1000
const MIN_SPAN_MS = 15 * 60 * 1000 // Минимальный масштаб окна — 15 минут.
const MAX_SPAN_MS = DAY_MS // Максимальный масштаб окна — 24 часа.
const MIN_ALLOWED_MS = Date.UTC(2000, 0, 1) // Защита от ухода в некорректные даты при резком рывке мыши.
const PLAYHEAD_GRAB_PX = 8 // Радиус захвата иглы для прямой перемотки вместо прокрутки шкалы.
const CANVAS_HEIGHT = 64
const RULER_HEIGHT = 18
const TRACK_TOP = 20
const TRACK_BOTTOM = 56

/** Сетка шагов делений на линейке (мс), от самых мелких к крупным. */
const TICK_STEPS_MS = [
  60 * 1000, // 1 мин
  2 * 60 * 1000, // 2 мин
  5 * 60 * 1000, // 5 мин
  10 * 60 * 1000, // 10 мин
  15 * 60 * 1000, // 15 мин
  30 * 60 * 1000, // 30 мин
  60 * 60 * 1000, // 1 ч
  2 * 60 * 60 * 1000, // 2 ч
  3 * 60 * 60 * 1000, // 3 ч
  4 * 60 * 60 * 1000, // 4 ч
  6 * 60 * 60 * 1000, // 6 ч
]

const KIND_COLORS: Record<string, string> = {
  motion: '#ff9f0a',
  plate: '#0a84ff',
  face: '#bf5af2',
  line: '#ffd60a',
  object: '#34c759',
}

function formatShortDate(dateIso: string): string {
  const [, m, d] = dateIso.split('-')
  return `${d}.${m}`
}

interface PreparedChunk {
  startMs: number
  endMs: number
  triggerType: string
}

interface PreparedMark {
  startMs: number
  endMs: number
  kind: string
  count: number
}

/**
 * Интерактивная шкала времени на <canvas> для единого плеера (LIVE + архив).
 *
 * Вынесена на canvas вместо DOM-элементов сознательно: при детальном масштабе
 * (корзины по 15 секунд дают до 5760 столбцов движения за сутки) браузерный DOM
 * тормозит при масштабировании колесом мыши и перетаскивании, тогда как 2D-холст
 * с devicePixelRatio перерисовывает всё за долю миллисекунды на 60 к/с.
 */
export default function CanvasTimeline({
  date,
  onDateChange,
  snapRequest,
  onVisibleRangeChange,
  timeZone,
  tzOffsetSec,
  items,
  detections,
  mode,
  playheadMs,
  loading = false,
  calendarDays = {},
  calendarLoading = false,
  onCalendarMonthChange,
  onSeek,
  onLive,
}: CanvasTimelineProps) {
  const { t } = useTranslation()
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const [width, setWidth] = useState(640)
  const [showMotion, setShowMotion] = useState(true)
  const [showObjects, setShowObjects] = useState(true)
  const [dragMode, setDragMode] = useState<'none' | 'pan' | 'scrub'>('none')
  const [hoverPlayhead, setHoverPlayhead] = useState(false)
  const [hoverInfo, setHoverInfo] = useState<{
    x: number
    ms: number
    summary: string | null
  } | null>(null)

  const today = todayIsoInZone(timeZone, tzOffsetSec)
  const todayBounds = useMemo(
    () => dayBoundsInZone(today, timeZone, tzOffsetSec),
    [today, timeZone, tzOffsetSec],
  )
  const maxEndMs = todayBounds.dayEndMs
  const initialDayBounds = useMemo(
    () => dayBoundsInZone(date, timeZone, tzOffsetSec),
    // Намеренно не сбрасываем окно при автоматической смене date во время drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const zoneBadge = useMemo(
    () => formatZoneBadge(timeZone, tzOffsetSec, todayBounds.dayStartMs),
    [todayBounds.dayStartMs, timeZone, tzOffsetSec],
  )

  const [viewport, setViewport] = useState<{ start: number; end: number }>({
    start: initialDayBounds.dayStartMs,
    end: initialDayBounds.dayEndMs,
  })

  // Позиционируем окно на целые сутки только по явному запросу родителя
  // (выбор даты, кнопки < / >, смена камеры или нажатие LIVE), чтобы при
  // прокрутке мышью через полночь шкала не «отпрыгивала» обратно.
  const lastSnapSeqRef = useRef<number | null>(null)
  const userPannedRef = useRef(false)
  useEffect(() => {
    if (!snapRequest) return
    if (lastSnapSeqRef.current === snapRequest.seq) return
    lastSnapSeqRef.current = snapRequest.seq
    userPannedRef.current = false
    const b = dayBoundsInZone(snapRequest.date, timeZone, tzOffsetSec)
    const span = Math.min(MAX_SPAN_MS, Math.max(MIN_SPAN_MS, b.dayEndMs - b.dayStartMs))
    const end = Math.min(maxEndMs, b.dayStartMs + span)
    const start = Math.max(MIN_ALLOWED_MS, end - span)
    setViewport({ start, end })
  }, [maxEndMs, snapRequest, timeZone, tzOffsetSec])

  // Уведомляем родителя о видимом диапазоне, чтобы он подгружал соседние дни.
  const onVisibleRangeChangeRef = useRef(onVisibleRangeChange)
  onVisibleRangeChangeRef.current = onVisibleRangeChange
  useEffect(() => {
    onVisibleRangeChangeRef.current?.(viewport.start, viewport.end, userPannedRef.current)
  }, [viewport.start, viewport.end])

  // Не ограничиваем окно границами одних суток: прокрутка может свободно
  // переходить через полночь на прошлые дни, а справа упирается в конец сегодняшнего дня.
  const clampViewport = useCallback((rawStart: number, rawSpan: number) => {
    const span = Math.min(MAX_SPAN_MS, Math.max(MIN_SPAN_MS, rawSpan))
    const maxStart = Math.max(MIN_ALLOWED_MS, maxEndMs - span)
    const start = Math.max(MIN_ALLOWED_MS, Math.min(maxStart, rawStart))
    return { start, end: start + span }
  }, [maxEndMs])

  const viewSpanMs = Math.max(MIN_SPAN_MS, viewport.end - viewport.start)
  const zoomFactor = MAX_SPAN_MS / viewSpanMs

  const chunks = useMemo<PreparedChunk[]>(() => {
    return items
      .map((it) => ({
        startMs: new Date(it.start_time).getTime(),
        endMs: new Date(it.end_time).getTime(),
        triggerType: it.trigger_type || '',
      }))
      .filter((c) => Number.isFinite(c.startMs) && Number.isFinite(c.endMs) && c.endMs > c.startMs)
      .sort((a, b) => a.startMs - b.startMs)
  }, [items])

  const mergedChunks = useMemo<{ startMs: number; endMs: number }[]>(() => {
    if (chunks.length === 0) return []
    const out: { startMs: number; endMs: number }[] = [
      { startMs: chunks[0].startMs, endMs: chunks[0].endMs },
    ]
    for (let i = 1; i < chunks.length; i++) {
      const cur = chunks[i]
      const prev = out[out.length - 1]
      // Объединяем пересекающиеся интервалы: иначе полупрозрачная заливка
      // рисуется дважды и даёт ложную светло-голубую полосу на стыке.
      if (cur.startMs <= prev.endMs) {
        prev.endMs = Math.max(prev.endMs, cur.endMs)
      } else {
        out.push({ startMs: cur.startMs, endMs: cur.endMs })
      }
    }
    return out
  }, [chunks])

  const marks = useMemo<PreparedMark[]>(() => {
    return detections
      .filter((m) => Number.isFinite(m.startMs) && Number.isFinite(m.endMs) && m.endMs >= m.startMs)
      .map((m) => ({
        startMs: m.startMs,
        endMs: Math.max(m.endMs, m.startMs + DAY_MS / 5760),
        kind: m.kind || 'object',
        count: m.count || 1,
      }))
  }, [detections])

  // Счётчики на кнопках фильтров считаем только по видимому окну,
  // чтобы цифры соответствовали текущей полосе прокрутки.
  const visibleMarks = useMemo(
    () => marks.filter((m) => m.endMs >= viewport.start && m.startMs <= viewport.end),
    [marks, viewport.end, viewport.start],
  )

  const motionTotal = useMemo(
    () => visibleMarks.reduce((acc, m) => (m.kind === 'motion' ? acc + m.count : acc), 0),
    [visibleMarks],
  )
  const objectsTotal = useMemo(
    () => visibleMarks.reduce((acc, m) => (m.kind !== 'motion' ? acc + m.count : acc), 0),
    [visibleMarks],
  )

  // Следим за шириной контейнера для чёткой high-DPI отрисовки.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => {
      const next = Math.floor(el.clientWidth)
      if (next > 0) setWidth(next)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Нативный wheel-обработчик с passive: false, чтобы масштабирование шкалы
  // колесом мыши не прокручивало страницу целиком.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0) return
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
      setViewport((prev) => {
        const curSpan = prev.end - prev.start
        const anchorMs = prev.start + ratio * curSpan
        const scale = e.deltaY < 0 ? 0.78 : 1.28
        const nextSpan = curSpan * scale
        return clampViewport(anchorMs - ratio * nextSpan, nextSpan)
      })
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [clampViewport])

  const zoomBy = useCallback((scale: number) => {
    setViewport((prev) => {
      const curSpan = prev.end - prev.start
      // Приближаем вокруг текущей позиции курсора, если он в видимом окне,
      // иначе — вокруг центра экрана.
      const anchorMs =
        playheadMs >= prev.start && playheadMs <= prev.end
          ? playheadMs
          : prev.start + curSpan / 2
      const ratio = (anchorMs - prev.start) / curSpan
      const nextSpan = curSpan * scale
      return clampViewport(anchorMs - ratio * nextSpan, nextSpan)
    })
  }, [clampViewport, playheadMs])

  // Состояние перетаскивания: либо панорамирование увеличенного окна,
  // либо прямая перемотка (если сдвиг за ползунок или шкала открыта целиком).
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startViewStart: number
    span: number
    scrubbing: boolean
    moved: boolean
  } | null>(null)

  const msFromClientX = useCallback((clientX: number): { ms: number; localX: number } => {
    const canvas = canvasRef.current
    if (!canvas) return { ms: viewport.start, localX: 0 }
    const rect = canvas.getBoundingClientRect()
    const localX = Math.max(0, Math.min(rect.width, clientX - rect.left))
    const ratio = rect.width > 0 ? localX / rect.width : 0
    return { ms: viewport.start + ratio * viewSpanMs, localX }
  }, [viewport.start, viewSpanMs])

  const emitSeek = useCallback((targetMs: number) => {
    const nowMs = Date.now()
    if (targetMs >= nowMs - 3000) {
      onLive()
      return
    }
    const bounded = Math.max(MIN_ALLOWED_MS, Math.min(nowMs, targetMs))
    onSeek(bounded)
  }, [onLive, onSeek])

  const getNeedleMs = () => (mode === 'live' ? Date.now() : playheadMs)

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return
    const { localX } = msFromClientX(e.clientX)
    const needleX = ((getNeedleMs() - viewport.start) / viewSpanMs) * width
    // Перетаскивание в любом месте шкалы (в том числе на масштабе 1.0×)
    // прокручивает ленту времени по часам и дням; захват самой иглы делает прямую перемотку.
    const scrubbing = Math.abs(localX - needleX) <= PLAYHEAD_GRAB_PX
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragMode(scrubbing ? 'scrub' : 'pan')
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startViewStart: viewport.start,
      span: viewSpanMs,
      scrubbing,
      moved: false,
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { ms, localX } = msFromClientX(e.clientX)
    const needleX = ((getNeedleMs() - viewport.start) / viewSpanMs) * width
    const nearNeedle = Math.abs(localX - needleX) <= PLAYHEAD_GRAB_PX
    setHoverPlayhead((prev) => (prev === nearNeedle ? prev : nearNeedle))

    // Ищем события вблизи курсора для всплывающей подсказки времени.
    const toleranceMs = (viewSpanMs / Math.max(width, 1)) * 6
    const near = marks.filter((m) => {
      if (m.kind === 'motion' && !showMotion) return false
      if (m.kind !== 'motion' && !showObjects) return false
      return ms >= m.startMs - toleranceMs && ms <= m.endMs + toleranceMs
    })
    let summary: string | null = null
    if (near.length > 0) {
      const motionCnt = near.filter((m) => m.kind === 'motion').reduce((s, m) => s + m.count, 0)
      const objCnt = near.filter((m) => m.kind !== 'motion').reduce((s, m) => s + m.count, 0)
      const parts: string[] = []
      if (motionCnt > 0) parts.push(`${t('timelinePlayer.filterMotion')}: ${motionCnt}`)
      if (objCnt > 0) parts.push(`${t('timelinePlayer.filterObjects')}: ${objCnt}`)
      summary = parts.join(' · ') || null
    }
    setHoverInfo({ x: localX, ms, summary })

    const drag = dragRef.current
    if (!drag) return
    const dx = e.clientX - drag.startX
    if (Math.abs(dx) > 4) drag.moved = true
    if (!drag.moved) return

    if (drag.scrubbing) {
      emitSeek(ms)
    } else if (width > 0) {
      userPannedRef.current = true
      const deltaMs = -(dx / width) * drag.span
      setViewport(clampViewport(drag.startViewStart + deltaMs, drag.span))
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    setDragMode('none')
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (!drag) return
    const { ms } = msFromClientX(e.clientX)
    if (!drag.moved || drag.scrubbing) {
      emitSeek(ms)
    }
  }

  // Основная отрисовка всех слоёв на canvas.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    canvas.width = Math.max(1, Math.floor(width * dpr))
    canvas.height = Math.floor(CANVAS_HEIGHT * dpr)

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, CANVAS_HEIGHT)

    const viewStart = viewport.start
    const viewEnd = viewport.end
    const span = Math.max(1, viewEnd - viewStart)
    const toX = (ms: number) => ((ms - viewStart) / span) * width

    // 1. Фон дорожки и линейки.
    ctx.fillStyle = '#0d1117'
    ctx.fillRect(0, 0, width, CANVAS_HEIGHT)
    ctx.fillStyle = '#151b23'
    ctx.fillRect(0, TRACK_TOP, width, TRACK_BOTTOM - TRACK_TOP)

    // 2. Адаптивная линейка настенного времени с выделенными границами суток.
    // Отсчитываем деления от полуночи первого видимого дня в поясе камеры,
    // чтобы часы оставались ровными при перетаскивании через 00:00.
    const firstDate = todayIsoInZone(timeZone, tzOffsetSec, viewStart)
    const firstDayStart = dayBoundsInZone(firstDate, timeZone, tzOffsetSec).dayStartMs
    const midnights = new Map<number, string>()
    let cursorDate = firstDate
    for (let i = 0; i < 4; i++) {
      const b = dayBoundsInZone(cursorDate, timeZone, tzOffsetSec)
      if (b.dayStartMs > viewEnd) break
      if (b.dayStartMs >= viewStart) midnights.set(b.dayStartMs, cursorDate)
      cursorDate = shiftDateIso(cursorDate, 1)
    }

    let stepMs = TICK_STEPS_MS[TICK_STEPS_MS.length - 1]
    for (const candidate of TICK_STEPS_MS) {
      if ((width * candidate) / span >= 54) {
        stepMs = candidate
        break
      }
    }
    const firstTickOffset = Math.ceil((viewStart - firstDayStart) / stepMs) * stepMs
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    for (let tMs = firstDayStart + firstTickOffset; tMs <= viewEnd; tMs += stepMs) {
      if (midnights.has(tMs)) continue
      const x = Math.round(toX(tMs)) + 0.5
      ctx.strokeStyle = 'rgba(255,255,255,0.08)'
      ctx.beginPath()
      ctx.moveTo(x, RULER_HEIGHT)
      ctx.lineTo(x, TRACK_BOTTOM)
      ctx.stroke()

      if (x > 20 && x < width - 20) {
        ctx.fillStyle = 'rgba(230,237,243,0.65)'
        ctx.fillText(formatClockInZone(tMs, false, timeZone, tzOffsetSec), x, RULER_HEIGHT / 2)
      }
    }

    // Границы суток рисуем поверх сетки, чтобы переход на другой день был хорошо заметен.
    for (const [mMs, mDate] of midnights.entries()) {
      const x = Math.round(toX(mMs)) + 0.5
      ctx.strokeStyle = 'rgba(255,255,255,0.34)'
      ctx.beginPath()
      ctx.moveTo(x, RULER_HEIGHT)
      ctx.lineTo(x, TRACK_BOTTOM)
      ctx.stroke()

      if (x > 18 && x < width - 18) {
        ctx.fillStyle = '#e6edf3'
        ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace'
        ctx.fillText(formatShortDate(mDate), x, RULER_HEIGHT / 2)
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
      }
    }

    // 3. Интервалы реально записанного архива (без подсветки пустых мест и наложений).
    for (const c of mergedChunks) {
      if (c.endMs < viewStart || c.startMs > viewEnd) continue
      const x1 = Math.max(0, toX(c.startMs))
      const x2 = Math.min(width, toX(c.endMs))
      const w = Math.max(1.5, x2 - x1)
      ctx.fillStyle = 'rgba(47, 129, 247, 0.42)'
      ctx.fillRect(x1, TRACK_TOP + 6, w, TRACK_BOTTOM - TRACK_TOP - 8)
      ctx.fillStyle = '#2f81f7'
      ctx.fillRect(x1, TRACK_TOP + 6, w, 2)
    }

    // Затемняем будущее время (справа от «сейчас»), чтобы не путать его с разрывом записи.
    const nowMs = Date.now()
    if (nowMs < viewEnd) {
      const nowX = Math.max(0, toX(nowMs))
      ctx.fillStyle = 'rgba(0,0,0,0.45)'
      ctx.fillRect(nowX, TRACK_TOP, width - nowX, TRACK_BOTTOM - TRACK_TOP)
    }

    // 5. Оранжевые столбики интенсивности движения (снизу дорожки вверх).
    if (showMotion) {
      ctx.fillStyle = 'rgba(255, 159, 10, 0.88)'
      for (const m of marks) {
        if (m.kind !== 'motion') continue
        if (m.endMs < viewStart || m.startMs > viewEnd) continue
        const x1 = Math.max(0, toX(m.startMs))
        const x2 = Math.min(width, toX(m.endMs))
        const w = Math.max(2, x2 - x1)
        const intensity = Math.min(1, Math.log2(m.count + 1) / 4)
        const barH = Math.max(4, Math.round(24 * intensity))
        ctx.fillRect(x1, TRACK_BOTTOM - 2 - barH, w, barH)
      }
    }

    // 6. Контрастные верхние метки детекций объектов/лиц/номеров/линий.
    if (showObjects) {
      for (const m of marks) {
        if (m.kind === 'motion') continue
        if (m.endMs < viewStart || m.startMs > viewEnd) continue
        const x1 = Math.max(0, toX(m.startMs))
        const x2 = Math.min(width, toX(m.endMs))
        const w = Math.max(2.5, x2 - x1)
        ctx.fillStyle = KIND_COLORS[m.kind] || KIND_COLORS.object
        ctx.fillRect(x1, TRACK_TOP + 1, w, 7)
      }
    }

    // 7. Линия курсора при наведении.
    if (hoverInfo) {
      const hx = Math.round(hoverInfo.x) + 0.5
      ctx.strokeStyle = 'rgba(255,255,255,0.4)'
      ctx.setLineDash([2, 2])
      ctx.beginPath()
      ctx.moveTo(hx, RULER_HEIGHT)
      ctx.lineTo(hx, TRACK_BOTTOM)
      ctx.stroke()
      ctx.setLineDash([])
    }

    // 8. Игла текущей позиции (красная в архиве, зелёная в LIVE).
    const needleMs = mode === 'live' ? nowMs : playheadMs
    if (needleMs >= viewStart && needleMs <= viewEnd) {
      const nx = toX(needleMs)
      const color = mode === 'live' ? '#3fb950' : '#ff453a'
      ctx.strokeStyle = color
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(nx, RULER_HEIGHT - 2)
      ctx.lineTo(nx, CANVAS_HEIGHT - 4)
      ctx.stroke()
      ctx.lineWidth = 1

      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(nx, RULER_HEIGHT - 1, 4, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(nx, RULER_HEIGHT - 1, 1.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }, [
    hoverInfo,
    marks,
    mergedChunks,
    mode,
    playheadMs,
    showMotion,
    showObjects,
    timeZone,
    tzOffsetSec,
    viewport.end,
    viewport.start,
    width,
  ])

  const hasArchive = useMemo(
    () => mergedChunks.some((c) => c.endMs >= viewport.start && c.startMs <= viewport.end),
    [mergedChunks, viewport.end, viewport.start],
  )
  const spansMultipleDays =
    todayIsoInZone(timeZone, tzOffsetSec, viewport.start) !==
    todayIsoInZone(timeZone, tzOffsetSec, Math.max(viewport.start, viewport.end - 1))
  const canvasCursor =
    dragMode === 'pan'
      ? 'grabbing'
      : dragMode === 'scrub' || hoverPlayhead
        ? 'ew-resize'
        : 'grab'

  return (
    <div style={{
      background: '#0d1117',
      borderTop: '1px solid rgba(255,255,255,0.08)',
      padding: '8px 10px 6px',
      userSelect: 'none',
    }}>
      {/* Верхняя панель шкалы: дата, фильтры слоёв, масштаб и LIVE */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        marginBottom: 6,
        flexWrap: 'wrap',
        fontSize: 12,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ padding: '2px 6px' }}
            onClick={() => onDateChange(shiftDateIso(date, -1))}
            title={t('timelinePlayer.prevDay')}
          >
            <ChevronLeft size={13} />
          </button>
          <TimelineDatePicker
            value={date}
            today={today}
            days={calendarDays}
            loading={calendarLoading}
            onChange={onDateChange}
            onMonthChange={(year, month) => onCalendarMonthChange?.(year, month)}
          />
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ padding: '2px 6px' }}
            onClick={() => onDateChange(shiftDateIso(date, 1))}
            disabled={date >= today}
            title={t('timelinePlayer.nextDay')}
          >
            <ChevronRight size={13} />
          </button>
          {zoneBadge && (
            <span
              title={timeZone || zoneBadge}
              style={{
                padding: '2px 6px',
                borderRadius: 4,
                fontSize: 10,
                fontFamily: 'ui-monospace, monospace',
                background: 'rgba(255,255,255,0.06)',
                color: '#8b949e',
                border: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              {zoneBadge}
            </span>
          )}
          {loading && <Loader2 size={13} className="spin" style={{ color: '#8b949e', marginLeft: 2 }} />}
        </div>

        {/* Фильтры слоёв отметок */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => setShowMotion((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '2px 8px',
              borderRadius: 12,
              fontSize: 11,
              cursor: 'pointer',
              border: `1px solid ${showMotion ? 'rgba(255,159,10,0.6)' : 'rgba(255,255,255,0.12)'}`,
              background: showMotion ? 'rgba(255,159,10,0.15)' : 'transparent',
              color: showMotion ? '#ffb340' : '#8b949e',
            }}
          >
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#ff9f0a' }} />
            {t('timelinePlayer.filterMotion')}
            {motionTotal > 0 && <span style={{ opacity: 0.8 }}>{motionTotal}</span>}
          </button>
          <button
            type="button"
            onClick={() => setShowObjects((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '2px 8px',
              borderRadius: 12,
              fontSize: 11,
              cursor: 'pointer',
              border: `1px solid ${showObjects ? 'rgba(52,199,89,0.55)' : 'rgba(255,255,255,0.12)'}`,
              background: showObjects ? 'rgba(52,199,89,0.14)' : 'transparent',
              color: showObjects ? '#6ee787' : '#8b949e',
            }}
          >
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#34c759' }} />
            {t('timelinePlayer.filterObjects')}
            {objectsTotal > 0 && <span style={{ opacity: 0.8 }}>{objectsTotal}</span>}
          </button>
        </div>

        {/* Масштаб и кнопка LIVE */}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ padding: '2px 6px' }}
            onClick={() => zoomBy(1.5)}
            disabled={viewSpanMs >= MAX_SPAN_MS - 1000}
            title={t('timelinePlayer.zoomOut')}
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            onClick={() => {
              const b = dayBoundsInZone(date, timeZone, tzOffsetSec)
              const end = Math.min(maxEndMs, b.dayEndMs)
              setViewport({ start: Math.max(MIN_ALLOWED_MS, end - MAX_SPAN_MS), end })
            }}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#8b949e',
              fontSize: 11,
              fontFamily: 'ui-monospace, monospace',
              minWidth: 38,
              textAlign: 'center',
              cursor: 'pointer',
            }}
          >
            {zoomFactor.toFixed(1)}×
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ padding: '2px 6px' }}
            onClick={() => zoomBy(0.65)}
            disabled={viewSpanMs <= MIN_SPAN_MS + 1000}
            title={t('timelinePlayer.zoomIn')}
          >
            <ZoomIn size={13} />
          </button>

          <button
            type="button"
            onClick={onLive}
            title={t('timelinePlayer.returnLive')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '3px 10px',
              borderRadius: 6,
              border: 'none',
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.04em',
              cursor: 'pointer',
              background: mode === 'live' ? '#238636' : 'rgba(255,255,255,0.14)',
              color: '#fff',
            }}
          >
            <span style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: mode === 'live' ? '#fff' : '#ff453a',
            }} />
            {t('timelinePlayer.live')}
          </button>
        </div>
      </div>

      {/* Интерактивный холст */}
      <div ref={wrapRef} style={{ position: 'relative', width: '100%' }}>
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (!dragRef.current) {
              setHoverInfo(null)
              setHoverPlayhead(false)
            }
          }}
          style={{
            display: 'block',
            width: '100%',
            height: CANVAS_HEIGHT,
            cursor: canvasCursor,
            borderRadius: 6,
            touchAction: 'none',
          }}
        />

        {hoverInfo && (
          <div style={{
            position: 'absolute',
            top: 2,
            left: Math.max(4, Math.min(width - (spansMultipleDays ? 185 : 150), hoverInfo.x - 36)),
            background: 'rgba(13,17,23,0.92)',
            border: '1px solid rgba(255,255,255,0.2)',
            color: '#fff',
            fontSize: 11,
            fontFamily: 'ui-monospace, monospace',
            padding: '2px 7px',
            borderRadius: 4,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            zIndex: 5,
          }}>
            {spansMultipleDays && (
              <span style={{ color: '#8b949e', marginRight: 5 }}>
                {formatShortDate(todayIsoInZone(timeZone, tzOffsetSec, hoverInfo.ms))}
              </span>
            )}
            {formatClockInZone(hoverInfo.ms, true, timeZone, tzOffsetSec)}
            {hoverInfo.summary && (
              <span style={{ color: '#ffb340', marginLeft: 6, fontFamily: 'sans-serif' }}>
                {hoverInfo.summary}
              </span>
            )}
          </div>
        )}

        {!loading && !hasArchive && (
          <div style={{
            position: 'absolute',
            left: 8,
            bottom: 10,
            fontSize: 11,
            color: 'rgba(230,237,243,0.45)',
            pointerEvents: 'none',
          }}>
            {t('timelinePlayer.noArchiveForDay')}
          </div>
        )}
      </div>
    </div>
  )
}
