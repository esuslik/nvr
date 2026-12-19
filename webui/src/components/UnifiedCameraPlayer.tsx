import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react'
import {
  eventsAPI,
  recordingsAPI,
  type CalendarDay,
  type Camera,
  type DetectionEvent,
  type TimelineDetectionMark,
  type TimelineItem,
} from '../api/client'
import { useToast } from '../context/ToastContext'
import { useServerClock } from '../hooks/useServerClock'
import {
  dayBoundsInZone,
  formatClockInZone,
  shiftDateIso,
  todayIsoInZone,
  zoneOffsetSecondsAt,
} from '../utils/cameraTimezone'
import ArchiveDetectionOverlay from './ArchiveDetectionOverlay'
import CanvasTimeline, { type TimelineDetectionAbsMark } from './CanvasTimeline'
import LivePlayer from './LivePlayer'

export interface UnifiedCameraPlayerProps {
  camera: Camera
  /** Живые адреса потоков (включая sub, выбранный родителем). */
  mseUrl?: string
  webrtcUrl?: string
  isOnline?: boolean
  muted?: boolean
  volume?: number
  showControls?: boolean
  /** Растягивать видеообласть по высоте родителя (нужно в развороте сетки). */
  fillHeight?: boolean
  onTransport?: (transport: 'webrtc' | 'mse' | null) => void
  /** Наложения поверх живого видео (DetectionOverlay, LiveOsd). */
  liveChildren?: React.ReactNode
  /** Заглушка для офлайн-камеры в режиме LIVE (позволяет всё равно смотреть архив). */
  offlinePlaceholder?: React.ReactNode
}

interface PreparedChunk {
  id: string
  filePath: string
  startTime: string
  endTime: string
  startMs: number
  endMs: number
}

interface DayTimelineData {
  date: string
  items: TimelineItem[]
  detections: TimelineDetectionMark[]
  dayStartMs: number
  dayEndMs: number
  timezone?: string
  tzOffsetSec?: number
}

const SPEEDS = [0.5, 1, 1.5, 2]
const TIMELINE_REFRESH_MS = 60_000
const VISIBLE_FETCH_DEBOUNCE_MS = 120
const MAX_FETCH_DATES_PER_DRAG = 7

/**
 * Единый плеер камеры: живой эфир (WebRTC/MSE) + архивные MP4-фрагменты + шкала.
 *
 * Зачем обёртка над LivePlayer вместо переделки самого LivePlayer:
 * в сетке из 16–36 плиток каждая ячейка должна оставаться максимально лёгкой,
 * а на карточке камеры и в развёрнутом просмотре оператор может переключиться
 * с живого эфира в прошлое прямо по шкале и вернуться обратно в LIVE одним кликом.
 */
export default function UnifiedCameraPlayer({
  camera,
  mseUrl,
  webrtcUrl,
  isOnline = true,
  muted = true,
  volume = 0.7,
  showControls = false,
  fillHeight = false,
  onTransport,
  liveChildren,
  offlinePlaceholder,
}: UnifiedCameraPlayerProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const { timezone: serverTimezone, offsetSeconds: serverOffsetSec } = useServerClock()

  const [timelineZone, setTimelineZone] = useState<{
    date: string
    timezone?: string
    tzOffsetSec?: number
    dayStartMs?: number
    dayEndMs?: number
  } | null>(null)

  const effectiveTz =
    camera.timezone ||
    timelineZone?.timezone ||
    (serverTimezone && serverTimezone !== 'Local' ? serverTimezone : undefined)

  const effectiveOffsetSec = camera.timezone
    ? (timelineZone?.timezone === camera.timezone && timelineZone.tzOffsetSec !== undefined
        ? timelineZone.tzOffsetSec
        : zoneOffsetSecondsAt(Date.now(), camera.timezone) ?? undefined)
    : timelineZone?.tzOffsetSec !== undefined
      ? timelineZone.tzOffsetSec
      : serverTimezone || serverOffsetSec !== 0
        ? serverOffsetSec
        : undefined

  const effectiveToday = todayIsoInZone(effectiveTz, effectiveOffsetSec)

  const [mode, setMode] = useState<'live' | 'archive'>('live')
  const [selectedDate, setSelectedDate] = useState<string>(() => effectiveToday)
  const [snapRequest, setSnapRequest] = useState<{ date: string; seq: number } | null>(() => ({
    date: effectiveToday,
    seq: 1,
  }))
  const snapSeqRef = useRef(1)
  const manualDateSelectedRef = useRef(false)
  const [dayCache, setDayCache] = useState<Record<string, DayTimelineData>>({})
  const dayCacheRef = useRef<Record<string, DayTimelineData>>({})
  const inFlightDatesRef = useRef<Set<string>>(new Set())
  const cacheEpochRef = useRef(0)
  const [loadingDatesCount, setLoadingDatesCount] = useState(0)
  const visibleRangeRef = useRef<{ start: number; end: number } | null>(null)
  const fetchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [calendarDays, setCalendarDays] = useState<Record<string, CalendarDay>>({})
  const [calendarLoading, setCalendarLoading] = useState(false)
  // Счётчик поколения защищает календарь от устаревших ответов при быстром переключении камер.
  const calendarEpochRef = useRef(0)

  // Храним ID фрагмента, а не индекс: при подгрузке прошлых дней во время
  // прокрутки массив sortedChunks растёт спереди, и индекс бы съехал.
  const [activeChunkId, setActiveChunkId] = useState<string | null>(null)
  const [playheadMs, setPlayheadMs] = useState<number>(() => Date.now())
  const [seekEpoch, setSeekEpoch] = useState(0)
  const pendingOffsetSecRef = useRef(0)

  const archiveVideoRef = useRef<HTMLVideoElement | null>(null)
  const [archivePlaying, setArchivePlaying] = useState(true)
  const [archiveMuted, setArchiveMuted] = useState(muted)
  const [speed, setSpeed] = useState(1)
  const [archiveEvents, setArchiveEvents] = useState<DetectionEvent[]>([])

  const requestSnap = useCallback((targetDate: string) => {
    snapSeqRef.current += 1
    setSnapRequest({ date: targetDate, seq: snapSeqRef.current })
  }, [])

  // При смене камеры сбрасываем просмотр в текущий живой эфир, чтобы не
  // остаться на архивном фрагменте предыдущей камеры.
  useEffect(() => {
    const initialDate = todayIsoInZone(camera.timezone || undefined, effectiveOffsetSec)
    manualDateSelectedRef.current = false
    calendarEpochRef.current += 1
    cacheEpochRef.current += 1
    if (fetchDebounceRef.current) {
      clearTimeout(fetchDebounceRef.current)
      fetchDebounceRef.current = null
    }
    dayCacheRef.current = {}
    inFlightDatesRef.current.clear()
    setDayCache({})
    setLoadingDatesCount(0)
    setCalendarDays({})
    setMode('live')
    setActiveChunkId(null)
    setTimelineZone(null)
    setSelectedDate(initialDate)
    requestSnap(initialDate)
    setPlayheadMs(Date.now())
    setArchiveEvents([])
  }, [camera.id, camera.timezone, requestSnap])

  // Подгружаем реальное наличие записей за месяц для календаря в плеере.
  // Передаём часовой пояс камеры, чтобы подсветка чисел совпадала со шкалой суток.
  const loadCalendarMonth = useCallback(async (year: number, month: number, background = false) => {
    const epoch = calendarEpochRef.current
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`
    if (!background) setCalendarLoading(true)
    try {
      const res = await recordingsAPI.calendar({
        year,
        month,
        camera_id: camera.id,
        tz: camera.timezone || undefined,
      })
      if (epoch !== calendarEpochRef.current) return
      setCalendarDays((prev) => {
        const next: Record<string, CalendarDay> = {}
        // Удаляем прежние записи только за обновляемый месяц, чтобы очищенные
        // ретеншном дни сразу переставали подсвечиваться.
        for (const [k, v] of Object.entries(prev)) {
          if (!k.startsWith(monthPrefix)) next[k] = v
        }
        for (const d of res.data.days || []) {
          next[d.date] = d
        }
        return next
      })
    } catch {
      // При временной ошибке оставляем уже загруженные отметки без сброса.
    } finally {
      if (!background && epoch === calendarEpochRef.current) {
        setCalendarLoading(false)
      }
    }
  }, [camera.id, camera.timezone])

  const handleCalendarMonthChange = useCallback((year: number, month: number) => {
    void loadCalendarMonth(year, month, false)
  }, [loadCalendarMonth])

  // При смене месяца выбранной даты заранее подгружаем его наличие архива,
  // чтобы при открытии календаря доступные числа были видны сразу.
  const selectedMonthKey = selectedDate.slice(0, 7)
  useEffect(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number)
    if (!Number.isFinite(y) || !Number.isFinite(m)) return
    void loadCalendarMonth(y, m, false)
  }, [selectedMonthKey, loadCalendarMonth])

  // Когда приходит часовой пояс сервера или камеры и оператор в LIVE (не выбирал
  // прошлый день вручную), переводим дату шкалы на «сегодня в поясе камеры».
  useEffect(() => {
    if (mode !== 'live' || manualDateSelectedRef.current) return
    if (selectedDate !== effectiveToday) {
      setSelectedDate(effectiveToday)
      requestSnap(effectiveToday)
    }
  }, [effectiveToday, mode, requestSnap, selectedDate])

  // Загружаем раскладку указанных суток в общий кеш дней (с дедупликацией
  // запросов и защитой от устаревших ответов при смене камеры).
  const fetchDay = useCallback(async (targetDate: string, opts?: { background?: boolean; force?: boolean }) => {
    const background = Boolean(opts?.background)
    const force = Boolean(opts?.force)
    if (!force && dayCacheRef.current[targetDate]) return
    if (inFlightDatesRef.current.has(targetDate)) return

    const epoch = cacheEpochRef.current
    inFlightDatesRef.current.add(targetDate)
    if (!background) setLoadingDatesCount((c) => c + 1)

    try {
      const res = await recordingsAPI.timeline({
        date: targetDate,
        camera_id: camera.id,
        tz: camera.timezone || undefined,
        bucket_sec: 15,
      })
      if (epoch !== cacheEpochRef.current) return

      const fallbackBounds = dayBoundsInZone(
        targetDate,
        camera.timezone || res.data.timezone || undefined,
        res.data.tz_offset_sec,
      )
      const dayStartMs =
        res.data.day_start_ms !== undefined && res.data.day_end_ms !== undefined && res.data.day_end_ms > res.data.day_start_ms
          ? res.data.day_start_ms
          : fallbackBounds.dayStartMs
      const dayEndMs =
        res.data.day_start_ms !== undefined && res.data.day_end_ms !== undefined && res.data.day_end_ms > res.data.day_start_ms
          ? res.data.day_end_ms
          : fallbackBounds.dayEndMs

      const entry: DayTimelineData = {
        date: res.data.date || targetDate,
        items: res.data.items || [],
        detections: res.data.detections || [],
        dayStartMs,
        dayEndMs,
        timezone: res.data.timezone || undefined,
        tzOffsetSec: res.data.tz_offset_sec,
      }
      dayCacheRef.current = { ...dayCacheRef.current, [targetDate]: entry }
      setDayCache((prev) => ({ ...prev, [targetDate]: entry }))

      setTimelineZone((prev) => {
        if (prev && prev.date === targetDate && prev.timezone === entry.timezone && prev.tzOffsetSec === entry.tzOffsetSec) {
          return prev
        }
        return {
          date: entry.date,
          timezone: entry.timezone,
          tzOffsetSec: entry.tzOffsetSec,
          dayStartMs: entry.dayStartMs,
          dayEndMs: entry.dayEndMs,
        }
      })
    } catch {
      // При ошибке не кешируем день, чтобы повторная прокрутка могла повторить запрос.
    } finally {
      inFlightDatesRef.current.delete(targetDate)
      if (!background && epoch === cacheEpochRef.current) {
        setLoadingDatesCount((c) => Math.max(0, c - 1))
      }
    }
  }, [camera.id, camera.timezone])

  // Загружаем выбранную дату сразу и заранее подгружаем предыдущий день,
  // чтобы первая прокрутка влево через 00:00 сразу показала архив без мигания.
  useEffect(() => {
    void fetchDay(selectedDate, { background: false })
    const prevDate = shiftDateIso(selectedDate, -1)
    if (prevDate <= effectiveToday) {
      void fetchDay(prevDate, { background: true })
    }
  }, [effectiveToday, fetchDay, selectedDate])

  // Следим за видимым окном шкалы во время перетаскивания: обновляем дату в шапке
  // по центру окна и лениво догружаем все попавшие в окно дни.
  const handleVisibleRangeChange = useCallback((startMs: number, endMs: number, userDriven: boolean) => {
    visibleRangeRef.current = { start: startMs, end: endMs }
    const centerMs = (startMs + endMs) / 2
    const centerDate = todayIsoInZone(effectiveTz, effectiveOffsetSec, centerMs)
    const clampedCenter = centerDate > effectiveToday ? effectiveToday : centerDate
    if (userDriven) {
      setSelectedDate((prev) => (prev === clampedCenter ? prev : clampedCenter))
      manualDateSelectedRef.current = clampedCenter !== effectiveToday
    }

    const missing: string[] = []
    let cursor = todayIsoInZone(effectiveTz, effectiveOffsetSec, startMs)
    const lastVisible = todayIsoInZone(effectiveTz, effectiveOffsetSec, Math.max(startMs, endMs - 1))
    const upper = lastVisible > effectiveToday ? effectiveToday : lastVisible
    while (cursor <= upper && missing.length < MAX_FETCH_DATES_PER_DRAG) {
      if (!dayCacheRef.current[cursor] && !inFlightDatesRef.current.has(cursor)) {
        missing.push(cursor)
      }
      cursor = shiftDateIso(cursor, 1)
    }

    if (fetchDebounceRef.current) {
      clearTimeout(fetchDebounceRef.current)
      fetchDebounceRef.current = null
    }
    if (missing.length > 0) {
      fetchDebounceRef.current = setTimeout(() => {
        fetchDebounceRef.current = null
        for (const d of missing) {
          void fetchDay(d, { background: false })
        }
      }, VISIBLE_FETCH_DEBOUNCE_MS)
    }
  }, [effectiveOffsetSec, effectiveToday, effectiveTz, fetchDay])

  useEffect(() => {
    return () => {
      if (fetchDebounceRef.current) {
        clearTimeout(fetchDebounceRef.current)
      }
    }
  }, [])

  // Если на экране виден сегодняшний день, обновляем его раз в минуту, чтобы
  // новые закрытые 5-минутные файлы и свежие метки появлялись без перезагрузки.
  useEffect(() => {
    const timer = setInterval(() => {
      const range = visibleRangeRef.current
      const todayBounds = dayBoundsInZone(effectiveToday, effectiveTz, effectiveOffsetSec)
      const todayVisible =
        !range || (range.end >= todayBounds.dayStartMs && range.start <= todayBounds.dayEndMs)
      if (!todayVisible && selectedDate !== effectiveToday) return

      void fetchDay(effectiveToday, { background: true, force: true })
      const [y, m] = effectiveToday.split('-').map(Number)
      if (Number.isFinite(y) && Number.isFinite(m)) {
        void loadCalendarMonth(y, m, true)
      }
    }, TIMELINE_REFRESH_MS)
    return () => clearInterval(timer)
  }, [effectiveOffsetSec, effectiveToday, effectiveTz, fetchDay, loadCalendarMonth, selectedDate])

  // В режиме LIVE двигаем иглу текущего времени раз в секунду.
  useEffect(() => {
    if (mode !== 'live') return
    setPlayheadMs(Date.now())
    const timer = setInterval(() => {
      setPlayheadMs(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [mode])

  // Объединяем фрагменты и метки движения из всех загруженных дней.
  const allItems = useMemo<TimelineItem[]>(() => {
    const byId = new Map<string, TimelineItem>()
    for (const day of Object.values(dayCache)) {
      for (const it of day.items) {
        byId.set(it.id, it)
      }
    }
    return Array.from(byId.values())
  }, [dayCache])

  const allDetections = useMemo<TimelineDetectionAbsMark[]>(() => {
    const out: TimelineDetectionAbsMark[] = []
    for (const day of Object.values(dayCache)) {
      const span = Math.max(1, day.dayEndMs - day.dayStartMs)
      for (const m of day.detections) {
        out.push({
          startMs: day.dayStartMs + m.start_ratio * span,
          endMs: day.dayStartMs + Math.max(m.end_ratio, m.start_ratio + 1 / 5760) * span,
          kind: m.kind || 'object',
          count: m.count || 1,
        })
      }
    }
    return out
  }, [dayCache])

  const sortedChunks = useMemo<PreparedChunk[]>(() => {
    return allItems
      .filter((it) => Boolean(it.file_path))
      .map((it) => ({
        id: it.id,
        filePath: it.file_path || '',
        startTime: it.start_time,
        endTime: it.end_time,
        startMs: new Date(it.start_time).getTime(),
        endMs: new Date(it.end_time).getTime(),
      }))
      .filter((c) => Number.isFinite(c.startMs) && Number.isFinite(c.endMs) && c.endMs > c.startMs)
      .sort((a, b) => a.startMs - b.startMs)
  }, [allItems])

  const activeChunkIndex = useMemo(() => {
    if (!activeChunkId) return null
    const idx = sortedChunks.findIndex((c) => c.id === activeChunkId)
    return idx >= 0 ? idx : null
  }, [activeChunkId, sortedChunks])

  const activeChunk =
    activeChunkIndex !== null ? sortedChunks[activeChunkIndex] : null

  const loadingTimeline = loadingDatesCount > 0

  // Следующий подряд фрагмент предзагружаем заранее, чтобы при переходе между
  // 5-минутными файлами браузер не тратил секунду на открытие нового соединения.
  const nextPreloadUrl = useMemo(() => {
    if (mode !== 'archive' || activeChunkIndex === null || !activeChunk) return null
    const next = sortedChunks[activeChunkIndex + 1]
    if (!next || next.startMs - activeChunk.endMs > 10_000) return null
    return recordingsAPI.fileUrl(next.filePath)
  }, [activeChunk, activeChunkIndex, mode, sortedChunks])

  const activeChunkUrl = useMemo(
    () => (activeChunk ? recordingsAPI.fileUrl(activeChunk.filePath) : ''),
    [activeChunk],
  )

  // Загружаем точные события (для рамок поверх архивного кадра) на период активного фрагмента.
  useEffect(() => {
    if (mode !== 'archive' || !activeChunk) {
      setArchiveEvents([])
      return
    }
    let alive = true
    eventsAPI
      .list({
        camera_id: camera.id,
        from: activeChunk.startTime,
        to: activeChunk.endTime,
        page_size: 200,
      })
      .then((res) => {
        if (alive) setArchiveEvents(res.data.events || [])
      })
      .catch(() => {
        if (alive) setArchiveEvents([])
      })
    return () => {
      alive = false
    }
  }, [activeChunk, camera.id, mode])

  // Применяем перемотку как при смене файла (после loadedmetadata), так и внутри
  // уже открытого 5-минутного файла (когда readyState >= 1).
  useEffect(() => {
    if (mode !== 'archive' || !activeChunk) return
    const v = archiveVideoRef.current
    if (!v) return
    const offset = pendingOffsetSecRef.current
    if (v.readyState >= 1) {
      const limit = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : offset
      v.currentTime = Math.max(0, Math.min(offset, Math.max(0, limit - 0.25)))
      if (v.paused && archivePlaying) {
        void v.play().catch(() => setArchivePlaying(false))
      }
    }
  }, [activeChunk, archivePlaying, mode, seekEpoch])

  // Скорость и звук применяем к элементу напрямую, чтобы не сбрасывались между фрагментами.
  useEffect(() => {
    const v = archiveVideoRef.current
    if (!v) return
    v.playbackRate = speed
    v.muted = archiveMuted
    v.volume = volume
  }, [activeChunk?.id, archiveMuted, mode, speed, volume])

  const handleReturnLive = useCallback(() => {
    manualDateSelectedRef.current = false
    setMode('live')
    setActiveChunkId(null)
    setSelectedDate(effectiveToday)
    requestSnap(effectiveToday)
    setPlayheadMs(Date.now())
  }, [effectiveToday, requestSnap])

  const handleDateChange = useCallback((nextDate: string) => {
    manualDateSelectedRef.current = nextDate !== effectiveToday
    setSelectedDate(nextDate)
    requestSnap(nextDate)
    void fetchDay(nextDate, { background: false })
  }, [effectiveToday, fetchDay, requestSnap])

  const handleSeek = useCallback((targetMs: number) => {
    const targetDate = todayIsoInZone(effectiveTz, effectiveOffsetSec, targetMs)
    if (targetDate === effectiveToday && targetMs >= Date.now() - 3000) {
      handleReturnLive()
      return
    }

    // Ищем фрагмент, покрывающий целевое время, по всем загруженным дням.
    let chosen: PreparedChunk | null = null
    for (let i = 0; i < sortedChunks.length; i++) {
      const c = sortedChunks[i]
      if (c.startMs <= targetMs && targetMs < c.endMs) {
        chosen = c
      }
    }

    let chosenStartTarget = targetMs
    let gapJump = false

    if (!chosen) {
      const dayEntry = dayCacheRef.current[targetDate]
      if (!dayEntry) {
        // День ещё не успел подгрузиться после резкого перетаскивания — запрашиваем его
        // вместо ложного сообщения об отсутствии архива.
        void fetchDay(targetDate, { background: false })
        return
      }
      const dayChunks = sortedChunks.filter(
        (c) => c.endMs > dayEntry.dayStartMs && c.startMs < dayEntry.dayEndMs,
      )
      if (dayChunks.length === 0) {
        toast.info(t('timelinePlayer.noArchiveForDay'))
        return
      }
      const nextChunk = dayChunks.find((c) => c.startMs >= targetMs)
      chosen = nextChunk || dayChunks[dayChunks.length - 1]
      chosenStartTarget = chosen.startMs
      gapJump = true
    }

    if (gapJump) {
      toast.info(t('timelinePlayer.noArchiveAtTime'))
    }

    const offsetSec = Math.max(0, (chosenStartTarget - chosen.startMs) / 1000)
    pendingOffsetSecRef.current = offsetSec
    setActiveChunkId(chosen.id)
    setMode('archive')
    setArchivePlaying(true)
    setPlayheadMs(chosen.startMs + offsetSec * 1000)
    setSeekEpoch((e) => e + 1)
  }, [effectiveOffsetSec, effectiveToday, effectiveTz, fetchDay, handleReturnLive, sortedChunks, t, toast])

  const handleArchiveEnded = useCallback(() => {
    if (activeChunkIndex === null || !activeChunk) return
    const nextIdx = activeChunkIndex + 1
    if (nextIdx < sortedChunks.length) {
      const next = sortedChunks[nextIdx]
      pendingOffsetSecRef.current = 0
      setActiveChunkId(next.id)
      setArchivePlaying(true)
      setPlayheadMs(next.startMs)
      setSeekEpoch((e) => e + 1)
      return
    }
    // Если последний фрагмент сегодняшнего дня доиграл до конца, плавно возвращаемся в LIVE.
    const activeDay = todayIsoInZone(effectiveTz, effectiveOffsetSec, activeChunk.startMs)
    if (activeDay === effectiveToday) {
      handleReturnLive()
    } else {
      setArchivePlaying(false)
    }
  }, [activeChunk, activeChunkIndex, effectiveOffsetSec, effectiveToday, effectiveTz, handleReturnLive, sortedChunks])

  const toggleArchivePlay = () => {
    const v = archiveVideoRef.current
    if (!v) return
    if (v.paused) {
      void v.play().then(() => setArchivePlaying(true)).catch(() => setArchivePlaying(false))
    } else {
      v.pause()
      setArchivePlaying(false)
    }
  }

  const seekRelative = (deltaSec: number) => {
    handleSeek(playheadMs + deltaSec * 1000)
  }

  const cycleSpeed = () => {
    setSpeed((prev) => {
      const idx = SPEEDS.indexOf(prev)
      return SPEEDS[(idx + 1) % SPEEDS.length]
    })
  }

  const showArchiveOverlayBoxes =
    (camera.osd?.enabled ?? true) && (camera.osd?.show_boxes ?? true)

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      width: '100%',
      height: fillHeight ? '100%' : undefined,
      minHeight: fillHeight ? 0 : undefined,
      background: '#000',
    }}>
      {/* Область видео: либо LIVE через WebRTC/MSE, либо архивный MP4 */}
      <div style={{
        position: 'relative',
        flex: fillHeight ? 1 : undefined,
        minHeight: fillHeight ? 0 : undefined,
        width: '100%',
        background: '#000',
      }}>
        {mode === 'live' ? (
          isOnline ? (
            <LivePlayer
              className={fillHeight ? 'unified-live-fill' : ''}
              mseUrl={mseUrl}
              webrtcUrl={webrtcUrl}
              muted={muted}
              volume={volume}
              showControls={showControls}
              onTransport={onTransport}
            >
              {liveChildren}
            </LivePlayer>
          ) : (
            offlinePlaceholder || (
              <div className="video-placeholder" style={{ position: 'relative' }}>
                <p style={{ color: 'var(--text-secondary)' }}>{t('cameraPage.offline')}</p>
              </div>
            )
          )
        ) : (
          <div
            className={`video-player-wrapper ${fillHeight ? 'unified-live-fill' : ''}`}
            style={{ position: 'relative', overflow: 'hidden' }}
          >
            <video
              ref={archiveVideoRef}
              key={activeChunk?.id || 'archive-empty'}
              src={activeChunkUrl}
              autoPlay
              playsInline
              className="video-player"
              onClick={toggleArchivePlay}
              onPlay={() => setArchivePlaying(true)}
              onPause={() => setArchivePlaying(false)}
              onLoadedMetadata={(e) => {
                const offset = pendingOffsetSecRef.current
                const d = e.currentTarget.duration
                if (offset > 0) {
                  const limit = Number.isFinite(d) && d > 0 ? d : offset
                  e.currentTarget.currentTime = Math.min(offset, Math.max(0, limit - 0.25))
                }
                e.currentTarget.playbackRate = speed
                e.currentTarget.muted = archiveMuted
                e.currentTarget.volume = volume
              }}
              onTimeUpdate={(e) => {
                if (!activeChunk) return
                setPlayheadMs(activeChunk.startMs + e.currentTarget.currentTime * 1000)
              }}
              onEnded={handleArchiveEnded}
              onError={handleArchiveEnded}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                background: '#000',
                cursor: 'pointer',
              }}
            />

            {/* Скрытая предзагрузка следующего 5-минутного фрагмента без мигания плеера */}
            {nextPreloadUrl && (
              <video
                key={`preload-${nextPreloadUrl}`}
                src={nextPreloadUrl}
                preload="auto"
                muted
                playsInline
                style={{ display: 'none' }}
              />
            )}

            {activeChunk && showArchiveOverlayBoxes && archiveEvents.length > 0 && (
              <ArchiveDetectionOverlay
                startTime={activeChunk.startTime}
                events={archiveEvents}
                videoRef={archiveVideoRef}
              />
            )}

            {/* Нижняя панель управления архивом (не пересекается с верхними кнопками GridPage) */}
            <div style={{
              position: 'absolute',
              left: 10,
              right: 10,
              bottom: 10,
              zIndex: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
              padding: '6px 10px',
              borderRadius: 8,
              background: 'rgba(13,17,23,0.82)',
              border: '1px solid rgba(255,255,255,0.14)',
              backdropFilter: 'blur(4px)',
              color: '#fff',
              fontSize: 12,
            }}>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '2px 7px',
                borderRadius: 4,
                background: 'rgba(255,69,58,0.22)',
                color: '#ff8a80',
                fontWeight: 700,
                fontSize: 11,
              }}>
                {t('timelinePlayer.archive')}
              </span>
              <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600 }}>
                {formatClockInZone(playheadMs, true, effectiveTz, effectiveOffsetSec)}
              </span>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 4 }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ padding: '2px 6px' }}
                  onClick={() => seekRelative(-5)}
                  title={t('timelinePlayer.back5s')}
                >
                  <RotateCcw size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ padding: '2px 8px' }}
                  onClick={toggleArchivePlay}
                  title={archivePlaying ? t('timelinePlayer.pause') : t('timelinePlayer.play')}
                >
                  {archivePlaying ? <Pause size={13} /> : <Play size={13} />}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ padding: '2px 6px' }}
                  onClick={() => seekRelative(5)}
                  title={t('timelinePlayer.forward5s')}
                >
                  <RotateCw size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ padding: '2px 7px', fontSize: 11, fontFamily: 'ui-monospace, monospace' }}
                  onClick={cycleSpeed}
                  title={t('timelinePlayer.speed')}
                >
                  {speed}×
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ padding: '2px 6px' }}
                  onClick={() => setArchiveMuted((m) => !m)}
                >
                  {archiveMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                </button>
              </div>

              <button
                type="button"
                onClick={handleReturnLive}
                style={{
                  marginLeft: 'auto',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '3px 10px',
                  borderRadius: 5,
                  border: 'none',
                  background: '#238636',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: 11,
                  cursor: 'pointer',
                }}
              >
                {t('timelinePlayer.live')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Интерактивная шкала архива и движения прямо под видео */}
      <CanvasTimeline
        date={selectedDate}
        onDateChange={handleDateChange}
        snapRequest={snapRequest}
        onVisibleRangeChange={handleVisibleRangeChange}
        timeZone={effectiveTz}
        tzOffsetSec={effectiveOffsetSec}
        items={allItems}
        detections={allDetections}
        mode={mode}
        playheadMs={playheadMs}
        loading={loadingTimeline}
        calendarDays={calendarDays}
        calendarLoading={calendarLoading}
        onCalendarMonthChange={handleCalendarMonthChange}
        onSeek={handleSeek}
        onLive={handleReturnLive}
      />
    </div>
  )
}
