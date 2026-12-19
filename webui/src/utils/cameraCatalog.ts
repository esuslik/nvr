import type {
  CameraCatalogModel,
  CameraCatalogVendor,
  EffectiveCameraProfile,
} from '../api/client'

export interface RtspTemplateParams {
  host: string
  port?: number
  user?: string
  password?: string
  channel?: number
}

/**
 * Кодирует логин/пароль для authority-части RTSP URL (совпадает с Go url.PathEscape):
 * спецсимволы вроде `!`, `@`, `#`, `:` не ломают разбор адреса потока.
 */
function escapeAuthority(raw: string): string {
  return encodeURIComponent(raw).replace(/[!'()*]/g, (c) =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  )
}

/**
 * Кодирует логин/пароль для query-строки (например, шаблоны Xiongmai).
 */
function escapeQuery(raw: string): string {
  return encodeURIComponent(raw)
    .replace(/%20/g, '+')
    .replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

/**
 * Преобразует шаблон RTSP в готовый адрес потока, подставляя host, port,
 * user, password и channel. Повторяет логику backend RenderRTSPTemplate.
 */
export function renderRtspTemplate(template: string, params: RtspTemplateParams): string {
  const tmpl = template.trim()
  let host = params.host.trim()
  if (!tmpl || !host) return ''

  let port = params.port && params.port > 0 ? params.port : 554
  // Если в адресе случайно остался порт (например, у старых камер host:port),
  // отделяем его, чтобы не получить неверный адрес вида host:11554:554.
  if (!host.startsWith('[') && host.includes(':') && host.indexOf(':') === host.lastIndexOf(':')) {
    const [h, p] = host.split(':')
    host = h.trim()
    const parsedPort = Number(p)
    if (!params.port && Number.isFinite(parsedPort) && parsedPort > 0) {
      port = parsedPort
    }
  }
  const channel = params.channel && params.channel > 0 ? params.channel : 1
  const user = params.user ?? ''
  const password = params.password ?? ''

  let auth = ''
  if (user && password) {
    auth = `${escapeAuthority(user)}:${escapeAuthority(password)}@`
  } else if (user) {
    auth = `${escapeAuthority(user)}@`
  }

  let out = tmpl
    .replace(/\{auth\}/g, () => auth)
    .replace(/\{host\}/g, () => host)
    .replace(/\{port\}/g, String(port))
    .replace(/\{user\}/g, () => escapeQuery(user))
    .replace(/\{password\}/g, () => escapeQuery(password))
    .replace(/\{channel\}/g, String(channel))

  // Если в шаблоне указаны {user}:{password}@ вручную, при пустых полях
  // убираем пустой префикс, чтобы получился валидный адрес без «:@».
  out = out.replace(/^rtsp:\/\/:@/, 'rtsp://').replace(/^rtsp:\/\/@/, 'rtsp://')
  return out
}

export function templateUsesPlaceholder(template: string, placeholder: string): boolean {
  return template.includes(`{${placeholder}}`)
}

/** Итоговый профиль подключения с учётом переопределений выбранной модели. */
export function getEffectiveProfile(
  vendor: CameraCatalogVendor | null | undefined,
  model?: CameraCatalogModel | null,
): EffectiveCameraProfile | null {
  if (!vendor) return null
  if (model?.effective) return model.effective
  return {
    connection_format: model?.connection_format || vendor.connection_format,
    rtsp_main_template: model?.rtsp_main_template || vendor.rtsp_main_template,
    rtsp_sub_template: model?.rtsp_sub_template || vendor.rtsp_sub_template,
    rtsp_default_port: model?.rtsp_default_port || vendor.rtsp_default_port,
    default_username: model?.default_username || vendor.default_username,
    default_channel: model?.default_channel || vendor.default_channel,
    monitor_method: model?.monitor_method || vendor.monitor_method,
    supports_ssh: model?.supports_ssh ?? vendor.supports_ssh,
    ssh_port: model?.ssh_port || vendor.ssh_port,
    supports_web: model?.supports_web ?? vendor.supports_web,
    web_protocol: model?.web_protocol || vendor.web_protocol,
    web_port: model?.web_port || vendor.web_port,
    web_path: model?.web_path || vendor.web_path,
  }
}

export const CONNECTION_FORMAT_LABELS: Record<string, string> = {
  rtsp: 'RTSP',
  onvif: 'ONVIF',
  isapi: 'ISAPI (Hikvision)',
  http_api: 'HTTP API',
  openipc: 'OpenIPC (Majestic)',
}

export const MONITOR_METHOD_LABELS: Record<string, string> = {
  rtsp_tcp: 'RTSP TCP-порт',
  onvif: 'ONVIF',
  isapi: 'ISAPI',
  http_api: 'HTTP API',
  openipc_http: 'OpenIPC HTTP',
  ping: 'ICMP Ping',
}

export function buildCameraWebUrl(
  host: string,
  protocol?: string,
  port?: number,
  path?: string,
): string {
  const cleanHost = host.trim()
  if (!cleanHost) return ''
  const proto = protocol === 'https' ? 'https' : 'http'
  const cleanPort = port && port > 0 ? port : proto === 'https' ? 443 : 80
  const defaultPort = proto === 'https' ? 443 : 80
  const portPart = cleanPort === defaultPort ? '' : `:${cleanPort}`
  const cleanPath = path ? (path.startsWith('/') ? path : `/${path}`) : '/'
  return `${proto}://${cleanHost}${portPart}${cleanPath}`
}
