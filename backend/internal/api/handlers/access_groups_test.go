package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/nvr/backend/internal/api/middleware"
	"github.com/nvr/backend/internal/domain"
	"github.com/nvr/backend/internal/service"
)

type fakeCameraGroupRepo struct {
	all         bool
	allowedIDs  []uuid.UUID
	groups      []domain.CameraGroup
	savedID     *uuid.UUID
	savedName   string
	savedNote   string
	savedCamIDs []uuid.UUID
	deletedID   uuid.UUID
	assignedCam uuid.UUID
	assignedGrp []uuid.UUID
}

func (f *fakeCameraGroupRepo) CameraAccess(context.Context, uuid.UUID) (bool, []uuid.UUID, error) {
	return f.all, f.allowedIDs, nil
}

func (f *fakeCameraGroupRepo) ListGroups(context.Context) ([]domain.CameraGroup, error) {
	return f.groups, nil
}

func (f *fakeCameraGroupRepo) SaveGroup(_ context.Context, id *uuid.UUID, name, note string, cameraIDs []uuid.UUID) (*domain.CameraGroup, error) {
	f.savedID = id
	f.savedName = name
	f.savedNote = note
	f.savedCamIDs = append([]uuid.UUID(nil), cameraIDs...)
	resID := uuid.New()
	if id != nil {
		resID = *id
	}
	return &domain.CameraGroup{
		ID:        resID,
		Name:      name,
		Note:      note,
		CameraIDs: append([]uuid.UUID(nil), cameraIDs...),
	}, nil
}

func (f *fakeCameraGroupRepo) DeleteGroup(_ context.Context, id uuid.UUID) error {
	f.deletedID = id
	return nil
}

func (f *fakeCameraGroupRepo) SetCameraGroups(_ context.Context, cameraID uuid.UUID, groupIDs []uuid.UUID) error {
	f.assignedCam = cameraID
	f.assignedGrp = append([]uuid.UUID(nil), groupIDs...)
	return nil
}

func TestAccessHandlerListGroupsFiltersByCameraAccess(t *testing.T) {
	camVisible := uuid.New()
	camHidden := uuid.New()
	groupID := uuid.New()

	repo := &fakeCameraGroupRepo{
		all:        false,
		allowedIDs: []uuid.UUID{camVisible},
		groups: []domain.CameraGroup{
			{ID: groupID, Name: "Двор", CameraIDs: []uuid.UUID{camVisible, camHidden}},
		},
	}
	h := NewAccessHandler(nil, service.NewCameraAccessService(repo), nil, nil, nil, nil, nil)

	// Наблюдатель без users.manage и без all_cameras видит в группе только доступную камеру.
	viewer := &domain.User{
		ID:          uuid.New(),
		Role:        domain.RoleViewer,
		Permissions: map[string]any{domain.PermCamerasView: true},
	}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/camera-groups", nil)
	req = req.WithContext(middleware.ContextWithUser(req.Context(), viewer))
	rec := httptest.NewRecorder()
	h.ListGroups(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	var got []domain.CameraGroup
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if len(got) != 1 || len(got[0].CameraIDs) != 1 || got[0].CameraIDs[0] != camVisible {
		t.Fatalf("filtered groups = %+v, want only %s", got, camVisible)
	}

	// Пользователь с правом users.manage получает все камеры группы.
	userAdmin := &domain.User{
		ID:          uuid.New(),
		Role:        domain.RoleViewer,
		Permissions: map[string]any{domain.PermUsersManage: true},
	}
	reqAdmin := httptest.NewRequest(http.MethodGet, "/api/v1/camera-groups", nil)
	reqAdmin = reqAdmin.WithContext(middleware.ContextWithUser(reqAdmin.Context(), userAdmin))
	recAdmin := httptest.NewRecorder()
	h.ListGroups(recAdmin, reqAdmin)

	var gotAdmin []domain.CameraGroup
	if err := json.Unmarshal(recAdmin.Body.Bytes(), &gotAdmin); err != nil {
		t.Fatalf("decode admin failed: %v", err)
	}
	if len(gotAdmin) != 1 || len(gotAdmin[0].CameraIDs) != 2 {
		t.Fatalf("users.manage groups = %+v, want 2 cameras", gotAdmin)
	}
}

func TestAccessHandlerSaveGroupValidatesAndPreservesHiddenCameras(t *testing.T) {
	camVisible := uuid.New()
	camHidden := uuid.New()
	groupID := uuid.New()

	repo := &fakeCameraGroupRepo{
		all:        false,
		allowedIDs: []uuid.UUID{camVisible},
		groups: []domain.CameraGroup{
			{ID: groupID, Name: "Смешанная", CameraIDs: []uuid.UUID{camHidden}},
		},
	}
	h := NewAccessHandler(nil, service.NewCameraAccessService(repo), nil, nil, nil, nil, nil)
	camMgr := &domain.User{
		ID:          uuid.New(),
		Role:        domain.RoleOperator,
		Permissions: map[string]any{domain.PermCamerasManage: true},
	}

	// Попытка явно включить чужую камеру должна отклоняться с 403.
	badBody, _ := json.Marshal(groupRequest{
		Name:      "Чужая",
		CameraIDs: []uuid.UUID{camHidden},
	})
	badReq := httptest.NewRequest(http.MethodPost, "/api/v1/camera-groups", bytes.NewReader(badBody))
	badReq = badReq.WithContext(middleware.ContextWithUser(badReq.Context(), camMgr))
	badRec := httptest.NewRecorder()
	h.SaveGroup(badRec, badReq)
	if badRec.Code != http.StatusForbidden {
		t.Fatalf("bad save status = %d, want 403", badRec.Code)
	}

	// Правка существующей группы с доступной камерой сохраняет невидимые камеры в БД,
	// но в ответе возвращает только видимые вызывающему.
	editBody, _ := json.Marshal(groupRequest{
		Name:      "Смешанная 2",
		CameraIDs: []uuid.UUID{camVisible},
	})
	editReq := httptest.NewRequest(http.MethodPut, "/api/v1/camera-groups/"+groupID.String(), bytes.NewReader(editBody))
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("id", groupID.String())
	editReq = editReq.WithContext(context.WithValue(
		middleware.ContextWithUser(editReq.Context(), camMgr),
		chi.RouteCtxKey,
		rctx,
	))
	editRec := httptest.NewRecorder()
	h.SaveGroup(editRec, editReq)
	if editRec.Code != http.StatusOK {
		t.Fatalf("edit status = %d, want 200: %s", editRec.Code, editRec.Body.String())
	}
	if len(repo.savedCamIDs) != 2 {
		t.Fatalf("saved in repo = %v, want both visible and hidden camera", repo.savedCamIDs)
	}

	var resp domain.CameraGroup
	if err := json.Unmarshal(editRec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode resp failed: %v", err)
	}
	if len(resp.CameraIDs) != 1 || resp.CameraIDs[0] != camVisible {
		t.Fatalf("response camera_ids = %v, want only [%s]", resp.CameraIDs, camVisible)
	}
}

func TestAccessHandlerSetCameraGroupsChecksAccess(t *testing.T) {
	camVisible := uuid.New()
	camHidden := uuid.New()
	g1 := uuid.New()

	repo := &fakeCameraGroupRepo{
		all:        false,
		allowedIDs: []uuid.UUID{camVisible},
	}
	h := NewAccessHandler(nil, service.NewCameraAccessService(repo), nil, nil, nil, nil, nil)
	camMgr := &domain.User{
		ID:          uuid.New(),
		Role:        domain.RoleOperator,
		Permissions: map[string]any{domain.PermCamerasManage: true},
	}

	makeReq := func(camID uuid.UUID, groups []uuid.UUID) *httptest.ResponseRecorder {
		body, _ := json.Marshal(cameraGroupsAssignRequest{GroupIDs: groups})
		req := httptest.NewRequest(http.MethodPut, "/api/v1/cameras/"+camID.String()+"/groups", bytes.NewReader(body))
		rctx := chi.NewRouteContext()
		rctx.URLParams.Add("id", camID.String())
		req = req.WithContext(context.WithValue(
			middleware.ContextWithUser(req.Context(), camMgr),
			chi.RouteCtxKey,
			rctx,
		))
		rec := httptest.NewRecorder()
		h.SetCameraGroups(rec, req)
		return rec
	}

	// Невидимая камера не должна раскрываться или изменяться оператором.
	if rec := makeReq(camHidden, []uuid.UUID{g1}); rec.Code != http.StatusNotFound {
		t.Fatalf("hidden camera status = %d, want 404", rec.Code)
	}

	// Видимая камера обновляется успешно.
	rec := makeReq(camVisible, []uuid.UUID{g1})
	if rec.Code != http.StatusOK {
		t.Fatalf("visible camera status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	if repo.assignedCam != camVisible || len(repo.assignedGrp) != 1 || repo.assignedGrp[0] != g1 {
		t.Fatalf("repo got cam=%s groups=%v, want cam=%s [%s]", repo.assignedCam, repo.assignedGrp, camVisible, g1)
	}
}
