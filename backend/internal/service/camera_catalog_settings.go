package service

import (
	"strings"

	"github.com/nvr/backend/internal/domain"
)

func setOrDeleteSettingString(cam *domain.Camera, key string, val string) {
	val = strings.TrimSpace(val)
	if val == "" {
		if cam.Settings != nil {
			delete(cam.Settings, key)
		}
		return
	}
	if cam.Settings == nil {
		cam.Settings = make(map[string]any)
	}
	cam.Settings[key] = val
}

func setOrDeleteSettingInt(cam *domain.Camera, key string, val *int) {
	if val == nil {
		return
	}
	if *val <= 0 {
		if cam.Settings != nil {
			delete(cam.Settings, key)
		}
		return
	}
	if cam.Settings == nil {
		cam.Settings = make(map[string]any)
	}
	cam.Settings[key] = *val
}

func applyCatalogSettingsOnCreate(cam *domain.Camera, req domain.CreateCameraRequest) {
	if v := strings.TrimSpace(req.CatalogVendorID); v != "" {
		setOrDeleteSettingString(cam, "catalog_vendor_id", v)
	}
	if m := strings.TrimSpace(req.CatalogModelID); m != "" {
		setOrDeleteSettingString(cam, "catalog_model_id", m)
	}
	setOrDeleteSettingInt(cam, "rtsp_port", req.RTSPPort)
	setOrDeleteSettingInt(cam, "stream_channel", req.StreamChannel)
	setOrDeleteSettingInt(cam, "ssh_port", req.SSHPort)
	setOrDeleteSettingInt(cam, "web_port", req.WebPort)
	if wp := strings.TrimSpace(req.WebProtocol); wp != "" {
		setOrDeleteSettingString(cam, "web_protocol", wp)
	}
	if path := strings.TrimSpace(req.WebPath); path != "" {
		setOrDeleteSettingString(cam, "web_path", path)
	}
}

func applyCatalogSettingsOnUpdate(cam *domain.Camera, req domain.UpdateCameraRequest) {
	if req.CatalogVendorID != nil {
		setOrDeleteSettingString(cam, "catalog_vendor_id", *req.CatalogVendorID)
	}
	if req.CatalogModelID != nil {
		setOrDeleteSettingString(cam, "catalog_model_id", *req.CatalogModelID)
	}
	setOrDeleteSettingInt(cam, "rtsp_port", req.RTSPPort)
	setOrDeleteSettingInt(cam, "stream_channel", req.StreamChannel)
	setOrDeleteSettingInt(cam, "ssh_port", req.SSHPort)
	setOrDeleteSettingInt(cam, "web_port", req.WebPort)
	if req.WebProtocol != nil {
		setOrDeleteSettingString(cam, "web_protocol", *req.WebProtocol)
	}
	if req.WebPath != nil {
		setOrDeleteSettingString(cam, "web_path", *req.WebPath)
	}
}
