import { useEffect, useRef, useState } from 'react'
import { authToken } from '../host/hostBridge'

// Очередь запросов кадров ограничивает число одновременных загрузок превью,
// чтобы при открытии большого списка камер браузер не перегружал сеть и сервер.
const PREVIEW_CONCURRENCY = 3
let previewRunning = 0
const previewQueue: (() => void)[] = []

function acquirePreviewSlot(): Promise<void> {
  if (previewRunning < PREVIEW_CONCURRENCY) {
    previewRunning++
    return Promise.resolve()
  }
  return new Promise((resolve) => previewQueue.push(resolve))
}

function releasePreviewSlot() {
  const next = previewQueue.shift()
  if (next) {
    next()
    return
  }
  previewRunning--
}

// THUMB_REFRESH_MS — период обновления превью в браузере (1 минута).
// Совпадает с циклом сохранения снимков на диск на сервере: браузер получает
// уже готовый JPEG с диска мгновенно, без опроса самой камеры.
const THUMB_REFRESH_MS = 60000
const THUMB_RETRY_MS = 5000
const THUMB_SLOT_TIMEOUT_MS = 15000
export const THUMB_WIDTH = 480

/**
 * Превью камеры в виде статичного JPEG с диска, обновляемого раз в минуту.
 *
 * Показываем blob URL последнего удачно загруженного снимка: при плановом
 * обновлении картинка не мигает и не ломается, а на холодном старте (когда
 * файла на диске ещё нет) повторяем запрос через короткую паузу.
 */
export default function CameraThumb({
  id,
  name,
  thumbWidth = THUMB_WIDTH,
}: {
  id: string
  name: string
  thumbWidth?: number
}) {
  const [src, setSrc] = useState('')
  const objectUrlRef = useRef<string | null>(null)
  const busyRef = useRef(false)
  const retryTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    let activeController: AbortController | null = null
    let retries = 0

    const buildSrc = () => {
      const token = authToken()
      const params = new URLSearchParams({ w: String(thumbWidth), t: String(Date.now()) })
      if (token) params.set('jwt', token)
      return `/api/v1/cameras/${id}/preview?${params.toString()}`
    }

    const fetchFrame = async () => {
      if (cancelled || busyRef.current) return
      await acquirePreviewSlot()
      if (cancelled) {
        releasePreviewSlot()
        return
      }
      busyRef.current = true
      activeController = new AbortController()
      const timeout = window.setTimeout(() => activeController?.abort(), THUMB_SLOT_TIMEOUT_MS)

      try {
        const resp = await fetch(buildSrc(), { signal: activeController.signal })
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const blob = await resp.blob()
        if (cancelled) return
        const nextUrl = URL.createObjectURL(blob)
        const prevUrl = objectUrlRef.current
        objectUrlRef.current = nextUrl
        setSrc(nextUrl)
        retries = 0
        if (prevUrl) URL.revokeObjectURL(prevUrl)
      } catch {
        // Если на диске ещё нет ни одного кадра при первом запуске сервера,
        // повторяем через короткую паузу; если старый кадр уже на экране — оставляем его.
        if (!cancelled && !objectUrlRef.current && retries < 4) {
          retries++
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null
            void fetchFrame()
          }, THUMB_RETRY_MS)
        }
      } finally {
        window.clearTimeout(timeout)
        activeController = null
        if (busyRef.current) {
          busyRef.current = false
          releasePreviewSlot()
        }
      }
    }

    void fetchFrame()

    const timer = window.setInterval(() => {
      // В фоновой вкладке кадры не запрашиваем, чтобы не нагружать браузер.
      if (document.visibilityState !== 'visible') return
      void fetchFrame()
    }, THUMB_REFRESH_MS)

    return () => {
      cancelled = true
      window.clearInterval(timer)
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
      activeController?.abort()
      if (busyRef.current) {
        busyRef.current = false
        releasePreviewSlot()
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
    }
  }, [id, thumbWidth])

  if (!src) return null

  return (
    <img
      src={src}
      alt={name}
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        borderRadius: thumbWidth < THUMB_WIDTH ? 4 : 8,
        background: '#000',
        display: 'block',
      }}
    />
  )
}
