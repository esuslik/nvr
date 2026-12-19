package handlers

import (
	"errors"
	"net/http"
	"regexp"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/nvr/backend/internal/domain"
	"github.com/nvr/backend/internal/repository/postgres"
)

var catalogCodePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{1,63}$`)

type CameraCatalogHandler struct {
	repo *postgres.CameraCatalogRepo
}

func NewCameraCatalogHandler(repo *postgres.CameraCatalogRepo) *CameraCatalogHandler {
	return &CameraCatalogHandler{repo: repo}
}

func normalizePort(p int, fallback int) int {
	if p >= 1 && p <= 65535 {
		return p
	}
	return fallback
}

func normalizeWebProtocol(p string, allowEmpty bool) string {
	p = strings.ToLower(strings.TrimSpace(p))
	if p == "" && allowEmpty {
		return ""
	}
	if p == "https" {
		return "https"
	}
	return "http"
}

func normalizeWebPath(p string, allowEmpty bool) string {
	p = strings.TrimSpace(p)
	if p == "" {
		if allowEmpty {
			return ""
		}
		return "/"
	}
	if !strings.HasPrefix(p, "/") {
		return "/" + p
	}
	return p
}

// ListVendors — GET /api/v1/camera-catalog/vendors
func (h *CameraCatalogHandler) ListVendors(w http.ResponseWriter, r *http.Request) {
	vendors, err := h.repo.ListVendors(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "не удалось загрузить справочник производителей"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"vendors":            vendors,
		"connection_formats": domain.ValidConnectionFormats,
		"monitor_methods":    domain.ValidMonitorMethods,
	})
}

func validateVendorInput(v *domain.CameraCatalogVendor, isNew bool) error {
	if isNew {
		v.Code = strings.ToLower(strings.TrimSpace(v.Code))
		if !catalogCodePattern.MatchString(v.Code) {
			return errors.New("код производителя: 2–64 символа (строчная латиница, цифры, дефис или подчёркивание)")
		}
	}
	v.Name = strings.TrimSpace(v.Name)
	if v.Name == "" {
		return errors.New("укажите название производителя")
	}
	v.ConnectionFormat = strings.TrimSpace(v.ConnectionFormat)
	if v.ConnectionFormat == "" {
		v.ConnectionFormat = domain.ConnFormatRTSP
	}
	if !domain.IsValidConnectionFormat(v.ConnectionFormat) {
		return errors.New("неизвестный формат подключения")
	}
	v.MonitorMethod = strings.TrimSpace(v.MonitorMethod)
	if v.MonitorMethod == "" {
		v.MonitorMethod = domain.MonitorRTSPTCP
	}
	if !domain.IsValidMonitorMethod(v.MonitorMethod) {
		return errors.New("неизвестный способ мониторинга")
	}
	v.RTSPMainTemplate = strings.TrimSpace(v.RTSPMainTemplate)
	v.RTSPSubTemplate = strings.TrimSpace(v.RTSPSubTemplate)
	v.RTSPDefaultPort = normalizePort(v.RTSPDefaultPort, 554)
	v.DefaultUsername = strings.TrimSpace(v.DefaultUsername)
	if v.DefaultChannel <= 0 {
		v.DefaultChannel = 1
	}
	v.SSHPort = normalizePort(v.SSHPort, 22)
	v.WebProtocol = normalizeWebProtocol(v.WebProtocol, false)
	v.WebPort = normalizePort(v.WebPort, 80)
	v.WebPath = normalizeWebPath(v.WebPath, false)
	v.Notes = strings.TrimSpace(v.Notes)
	return nil
}

func validateModelInput(m *domain.CameraCatalogModel) error {
	m.Name = strings.TrimSpace(m.Name)
	if m.Name == "" {
		return errors.New("укажите название модели")
	}
	m.ConnectionFormat = strings.TrimSpace(m.ConnectionFormat)
	if m.ConnectionFormat != "" && !domain.IsValidConnectionFormat(m.ConnectionFormat) {
		return errors.New("неизвестный формат подключения")
	}
	m.MonitorMethod = strings.TrimSpace(m.MonitorMethod)
	if m.MonitorMethod != "" && !domain.IsValidMonitorMethod(m.MonitorMethod) {
		return errors.New("неизвестный способ мониторинга")
	}
	m.RTSPMainTemplate = strings.TrimSpace(m.RTSPMainTemplate)
	m.RTSPSubTemplate = strings.TrimSpace(m.RTSPSubTemplate)
	if m.RTSPDefaultPort != nil && (*m.RTSPDefaultPort < 1 || *m.RTSPDefaultPort > 65535) {
		return errors.New("RTSP-порт должен быть от 1 до 65535")
	}
	m.DefaultUsername = strings.TrimSpace(m.DefaultUsername)
	if m.DefaultChannel != nil && *m.DefaultChannel < 1 {
		return errors.New("номер канала должен быть не меньше 1")
	}
	if m.SSHPort != nil && (*m.SSHPort < 1 || *m.SSHPort > 65535) {
		return errors.New("SSH-порт должен быть от 1 до 65535")
	}
	m.WebProtocol = normalizeWebProtocol(m.WebProtocol, true)
	if m.WebPort != nil && (*m.WebPort < 1 || *m.WebPort > 65535) {
		return errors.New("Web-порт должен быть от 1 до 65535")
	}
	m.WebPath = normalizeWebPath(m.WebPath, true)
	m.Notes = strings.TrimSpace(m.Notes)
	return nil
}

// CreateVendor — POST /api/v1/camera-catalog/vendors
func (h *CameraCatalogHandler) CreateVendor(w http.ResponseWriter, r *http.Request) {
	var req domain.CameraCatalogVendor
	if err := decodeJSONBody(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := validateVendorInput(&req, true); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	created, err := h.repo.CreateVendor(r.Context(), &req)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, postgres.ErrCatalogVendorCodeTaken) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

// UpdateVendor — PUT /api/v1/camera-catalog/vendors/{id}
func (h *CameraCatalogHandler) UpdateVendor(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	var req domain.CameraCatalogVendor
	if err := decodeJSONBody(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := validateVendorInput(&req, false); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	updated, err := h.repo.UpdateVendor(r.Context(), id, &req)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, postgres.ErrCatalogVendorNotFound) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// DeleteVendor — DELETE /api/v1/camera-catalog/vendors/{id}
func (h *CameraCatalogHandler) DeleteVendor(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	if err := h.repo.DeleteVendor(r.Context(), id); err != nil {
		status := http.StatusBadRequest
		switch {
		case errors.Is(err, postgres.ErrCatalogVendorNotFound):
			status = http.StatusNotFound
		case errors.Is(err, postgres.ErrCatalogVendorSystem):
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// CreateModel — POST /api/v1/camera-catalog/vendors/{vendorId}/models
func (h *CameraCatalogHandler) CreateModel(w http.ResponseWriter, r *http.Request) {
	vendorID, err := uuid.Parse(chi.URLParam(r, "vendorId"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid vendorId"})
		return
	}
	var req domain.CameraCatalogModel
	if err := decodeJSONBody(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := validateModelInput(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	updatedVendor, err := h.repo.CreateModel(r.Context(), vendorID, &req)
	if err != nil {
		status := http.StatusInternalServerError
		switch {
		case errors.Is(err, postgres.ErrCatalogVendorNotFound):
			status = http.StatusNotFound
		case errors.Is(err, postgres.ErrCatalogModelNameTaken):
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, updatedVendor)
}

// UpdateModel — PUT /api/v1/camera-catalog/models/{id}
func (h *CameraCatalogHandler) UpdateModel(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	var req domain.CameraCatalogModel
	if err := decodeJSONBody(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := validateModelInput(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	updatedVendor, err := h.repo.UpdateModel(r.Context(), id, &req)
	if err != nil {
		status := http.StatusInternalServerError
		switch {
		case errors.Is(err, postgres.ErrCatalogModelNotFound):
			status = http.StatusNotFound
		case errors.Is(err, postgres.ErrCatalogModelNameTaken):
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, updatedVendor)
}

// DeleteModel — DELETE /api/v1/camera-catalog/models/{id}
func (h *CameraCatalogHandler) DeleteModel(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	if err := h.repo.DeleteModel(r.Context(), id); err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, postgres.ErrCatalogModelNotFound) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}
