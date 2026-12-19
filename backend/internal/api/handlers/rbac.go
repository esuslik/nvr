package handlers

import (
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/nvr/backend/internal/repository/postgres"
	"github.com/nvr/backend/internal/service"
)

// ListRoles — GET /api/v1/roles
func (h *UserHandler) ListRoles(w http.ResponseWriter, r *http.Request) {
	roles, err := h.svc.ListRoles(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "не удалось прочитать роли"})
		return
	}
	writeJSON(w, http.StatusOK, roles)
}

// CreateRole — POST /api/v1/roles
func (h *UserHandler) CreateRole(w http.ResponseWriter, r *http.Request) {
	var req service.RoleRequest
	if err := decodeJSONBody(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	role, err := h.svc.CreateRole(r.Context(), req)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, postgres.ErrRoleSlugTaken) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, role)
}

// UpdateRole — PUT /api/v1/roles/{slug}
func (h *UserHandler) UpdateRole(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	var req service.RoleRequest
	if err := decodeJSONBody(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	role, err := h.svc.UpdateRole(r.Context(), slug, req)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, postgres.ErrRoleNotFound) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, role)
}

// DeleteRole — DELETE /api/v1/roles/{slug}
func (h *UserHandler) DeleteRole(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	if err := h.svc.DeleteRole(r.Context(), slug); err != nil {
		status := http.StatusBadRequest
		switch {
		case errors.Is(err, postgres.ErrRoleNotFound):
			status = http.StatusNotFound
		case errors.Is(err, postgres.ErrRoleInUse), errors.Is(err, postgres.ErrRoleSystem):
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// ListUserGroups — GET /api/v1/user-groups
func (h *UserHandler) ListUserGroups(w http.ResponseWriter, r *http.Request) {
	groups, err := h.svc.ListUserGroups(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "не удалось прочитать группы пользователей"})
		return
	}
	writeJSON(w, http.StatusOK, groups)
}

// CreateUserGroup — POST /api/v1/user-groups
func (h *UserHandler) CreateUserGroup(w http.ResponseWriter, r *http.Request) {
	var req service.UserGroupRequest
	if err := decodeJSONBody(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	group, err := h.svc.CreateUserGroup(r.Context(), req)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, postgres.ErrUserGroupNameTaken) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, group)
}

// UpdateUserGroup — PUT /api/v1/user-groups/{id}
func (h *UserHandler) UpdateUserGroup(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	var req service.UserGroupRequest
	if err := decodeJSONBody(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	group, err := h.svc.UpdateUserGroup(r.Context(), id, req)
	if err != nil {
		status := http.StatusBadRequest
		switch {
		case errors.Is(err, postgres.ErrUserGroupNotFound):
			status = http.StatusNotFound
		case errors.Is(err, postgres.ErrUserGroupNameTaken):
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, group)
}

// DeleteUserGroup — DELETE /api/v1/user-groups/{id}
func (h *UserHandler) DeleteUserGroup(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	if err := h.svc.DeleteUserGroup(r.Context(), id); err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, postgres.ErrUserGroupNotFound) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}
