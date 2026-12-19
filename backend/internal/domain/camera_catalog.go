package domain

import (
	"net/url"
	"strconv"
	"strings"
)

// Допустимые форматы подключения и способы мониторинга для справочника камер.
const (
	ConnFormatRTSP    = "rtsp"
	ConnFormatONVIF   = "onvif"
	ConnFormatISAPI   = "isapi"
	ConnFormatHTTPAPI = "http_api"
	ConnFormatOpenIPC = "openipc"

	MonitorRTSPTCP     = "rtsp_tcp"
	MonitorONVIF       = "onvif"
	MonitorISAPI       = "isapi"
	MonitorHTTPAPI     = "http_api"
	MonitorOpenIPCHTTP = "openipc_http"
	MonitorPing        = "ping"
)

var ValidConnectionFormats = []string{
	ConnFormatRTSP, ConnFormatONVIF, ConnFormatISAPI, ConnFormatHTTPAPI, ConnFormatOpenIPC,
}

var ValidMonitorMethods = []string{
	MonitorRTSPTCP, MonitorONVIF, MonitorISAPI, MonitorHTTPAPI, MonitorOpenIPCHTTP, MonitorPing,
}

func IsValidConnectionFormat(v string) bool {
	for _, f := range ValidConnectionFormats {
		if f == v {
			return true
		}
	}
	return false
}

func IsValidMonitorMethod(v string) bool {
	for _, m := range ValidMonitorMethods {
		if m == v {
			return true
		}
	}
	return false
}

// EffectiveCameraProfile — итоговые параметры подключения (после наложения
// переопределений модели поверх настроек производителя).
type EffectiveCameraProfile struct {
	ConnectionFormat string `json:"connection_format"`
	RTSPMainTemplate string `json:"rtsp_main_template"`
	RTSPSubTemplate  string `json:"rtsp_sub_template"`
	RTSPDefaultPort  int    `json:"rtsp_default_port"`
	DefaultUsername  string `json:"default_username"`
	DefaultChannel   int    `json:"default_channel"`
	MonitorMethod    string `json:"monitor_method"`
	SupportsSSH      bool   `json:"supports_ssh"`
	SSHPort          int    `json:"ssh_port"`
	SupportsWeb      bool   `json:"supports_web"`
	WebProtocol      string `json:"web_protocol"`
	WebPort          int    `json:"web_port"`
	WebPath          string `json:"web_path"`
}

// CameraCatalogVendor — производитель камер в справочнике.
type CameraCatalogVendor struct {
	ID               string               `json:"id"`
	Code             string               `json:"code"`
	Name             string               `json:"name"`
	ConnectionFormat string               `json:"connection_format"`
	RTSPMainTemplate string               `json:"rtsp_main_template"`
	RTSPSubTemplate  string               `json:"rtsp_sub_template"`
	RTSPDefaultPort  int                  `json:"rtsp_default_port"`
	DefaultUsername  string               `json:"default_username"`
	DefaultChannel   int                  `json:"default_channel"`
	MonitorMethod    string               `json:"monitor_method"`
	SupportsSSH      bool                 `json:"supports_ssh"`
	SSHPort          int                  `json:"ssh_port"`
	SupportsWeb      bool                 `json:"supports_web"`
	WebProtocol      string               `json:"web_protocol"`
	WebPort          int                  `json:"web_port"`
	WebPath          string               `json:"web_path"`
	Notes            string               `json:"notes"`
	IsSystem         bool                 `json:"is_system"`
	Models           []CameraCatalogModel `json:"models"`
}

// CameraCatalogModel — модель камеры внутри производителя.
// Пустые и nil-поля наследуются от производителя.
type CameraCatalogModel struct {
	ID               string                 `json:"id"`
	VendorID         string                 `json:"vendor_id"`
	Name             string                 `json:"name"`
	ConnectionFormat string                 `json:"connection_format"`
	RTSPMainTemplate string                 `json:"rtsp_main_template"`
	RTSPSubTemplate  string                 `json:"rtsp_sub_template"`
	RTSPDefaultPort  *int                   `json:"rtsp_default_port"`
	DefaultUsername  string                 `json:"default_username"`
	DefaultChannel   *int                   `json:"default_channel"`
	MonitorMethod    string                 `json:"monitor_method"`
	SupportsSSH      *bool                  `json:"supports_ssh"`
	SSHPort          *int                   `json:"ssh_port"`
	SupportsWeb      *bool                  `json:"supports_web"`
	WebProtocol      string                 `json:"web_protocol"`
	WebPort          *int                   `json:"web_port"`
	WebPath          string                 `json:"web_path"`
	Notes            string                 `json:"notes"`
	Effective        EffectiveCameraProfile `json:"effective"`
}

// MergeCameraProfile вычисляет итоговые параметры модели поверх производителя.
func MergeCameraProfile(v CameraCatalogVendor, m CameraCatalogModel) EffectiveCameraProfile {
	eff := EffectiveCameraProfile{
		ConnectionFormat: v.ConnectionFormat,
		RTSPMainTemplate: v.RTSPMainTemplate,
		RTSPSubTemplate:  v.RTSPSubTemplate,
		RTSPDefaultPort:  v.RTSPDefaultPort,
		DefaultUsername:  v.DefaultUsername,
		DefaultChannel:   v.DefaultChannel,
		MonitorMethod:    v.MonitorMethod,
		SupportsSSH:      v.SupportsSSH,
		SSHPort:          v.SSHPort,
		SupportsWeb:      v.SupportsWeb,
		WebProtocol:      v.WebProtocol,
		WebPort:          v.WebPort,
		WebPath:          v.WebPath,
	}
	if m.ConnectionFormat != "" {
		eff.ConnectionFormat = m.ConnectionFormat
	}
	if m.RTSPMainTemplate != "" {
		eff.RTSPMainTemplate = m.RTSPMainTemplate
	}
	if m.RTSPSubTemplate != "" {
		eff.RTSPSubTemplate = m.RTSPSubTemplate
	}
	if m.RTSPDefaultPort != nil && *m.RTSPDefaultPort > 0 {
		eff.RTSPDefaultPort = *m.RTSPDefaultPort
	}
	if m.DefaultUsername != "" {
		eff.DefaultUsername = m.DefaultUsername
	}
	if m.DefaultChannel != nil && *m.DefaultChannel > 0 {
		eff.DefaultChannel = *m.DefaultChannel
	}
	if m.MonitorMethod != "" {
		eff.MonitorMethod = m.MonitorMethod
	}
	if m.SupportsSSH != nil {
		eff.SupportsSSH = *m.SupportsSSH
	}
	if m.SSHPort != nil && *m.SSHPort > 0 {
		eff.SSHPort = *m.SSHPort
	}
	if m.SupportsWeb != nil {
		eff.SupportsWeb = *m.SupportsWeb
	}
	if m.WebProtocol != "" {
		eff.WebProtocol = m.WebProtocol
	}
	if m.WebPort != nil && *m.WebPort > 0 {
		eff.WebPort = *m.WebPort
	}
	if m.WebPath != "" {
		eff.WebPath = m.WebPath
	}
	return eff
}

// RTSPTemplateParams — значения подстановки для генерации RTSP-адреса из шаблона.
type RTSPTemplateParams struct {
	Host     string
	Port     int
	Username string
	Password string
	Channel  int
}

// RenderRTSPTemplate подставляет адрес, порт, логин, пароль и канал в шаблон RTSP.
//
// Спецсимволы в логине и пароле кодируются (PathEscape для части {auth} и
// QueryEscape для прямых {user}/{password} в query-строках Xiongmai), чтобы
// символы вроде `!`, `@`, `#` и `:` не ломали разбор URL.
func RenderRTSPTemplate(tmpl string, p RTSPTemplateParams) string {
	tmpl = strings.TrimSpace(tmpl)
	host := strings.TrimSpace(p.Host)
	if tmpl == "" || host == "" {
		return ""
	}
	port := p.Port
	if port <= 0 {
		port = 554
	}
	channel := p.Channel
	if channel <= 0 {
		channel = 1
	}

	user := p.Username
	pass := p.Password

	// В authority-части ({auth}) используем стандартный RFC 3986 кодировщик userinfo
	// из net/url: в отличие от PathEscape он кодирует «@», «:», «/», «?» и «#».
	// Дополнительно кодируем «!», как и на фронтенде, чтобы поведение совпадало с go2rtc.
	auth := ""
	if user != "" && pass != "" {
		auth = strings.ReplaceAll(url.UserPassword(user, pass).String(), "!", "%21") + "@"
	} else if user != "" {
		auth = strings.ReplaceAll(url.User(user).String(), "!", "%21") + "@"
	}

	replacer := strings.NewReplacer(
		"{auth}", auth,
		"{host}", host,
		"{port}", strconv.Itoa(port),
		"{user}", url.QueryEscape(user),
		"{password}", url.QueryEscape(pass),
		"{channel}", strconv.Itoa(channel),
	)
	out := replacer.Replace(tmpl)
	// Если в шаблоне явно написали {user}:{password}@, а логин и пароль пустые,
	// убираем пустые разделители «:@».
	out = strings.Replace(out, "rtsp://:@", "rtsp://", 1)
	out = strings.Replace(out, "rtsp://@", "rtsp://", 1)
	return out
}
