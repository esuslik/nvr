package service

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/google/uuid"
	"github.com/nvr/backend/internal/domain"
)

type fakePreviewRepo struct {
	cams map[uuid.UUID]domain.Camera
}

func (f *fakePreviewRepo) List(context.Context) ([]domain.Camera, error) {
	out := make([]domain.Camera, 0, len(f.cams))
	for _, c := range f.cams {
		out = append(out, c)
	}
	return out, nil
}

func (f *fakePreviewRepo) GetByID(_ context.Context, id uuid.UUID) (*domain.Camera, error) {
	cam, ok := f.cams[id]
	if !ok {
		return nil, os.ErrNotExist
	}
	c := cam
	return &c, nil
}

func encodeTestJPEG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{R: 40, G: 120, B: 220, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg.Encode: %v", err)
	}
	return buf.Bytes()
}

func TestCameraPreviewServiceSavesAndServesFromDisk(t *testing.T) {
	camID := uuid.New()
	sample := encodeTestJPEG(t, 800, 450)
	var hits atomic.Int32

	go2rtcSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/api/frame.jpeg" || r.URL.Query().Get("src") != camID.String() {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write(sample)
	}))
	defer go2rtcSrv.Close()

	dir := t.TempDir()
	repo := &fakePreviewRepo{
		cams: map[uuid.UUID]domain.Camera{
			camID: {
				ID:      camID,
				Name:    "Test",
				IP:      "198.51.100.10:42554",
				Enabled: true,
			},
		},
	}

	svc := NewCameraPreviewService(repo).
		WithGo2rtcAPI(go2rtcSrv.URL).
		WithStorageDir(dir)

	ctx := context.Background()
	svc.collectAll(ctx)

	if hits.Load() != 1 {
		t.Fatalf("expected 1 go2rtc fetch during collectAll, got %d", hits.Load())
	}
	mainPath := filepath.Join(dir, camID.String()+".jpg")
	compactPath := filepath.Join(dir, camID.String()+"_240.jpg")
	if _, err := os.Stat(mainPath); err != nil {
		t.Fatalf("expected %s to exist: %v", mainPath, err)
	}
	if _, err := os.Stat(compactPath); err != nil {
		t.Fatalf("expected %s to exist: %v", compactPath, err)
	}

	// Останавливаем go2rtc — пока файл на диске свежий, Frame должен отдать его с диска.
	go2rtcSrv.Close()

	frameTile, ctTile, err := svc.Frame(ctx, camID, 480)
	if err != nil {
		t.Fatalf("Frame(480) from disk failed: %v", err)
	}
	if ctTile != "image/jpeg" || !isJPEG(frameTile) {
		t.Fatalf("unexpected tile frame: ct=%q jpeg=%v", ctTile, isJPEG(frameTile))
	}

	frameList, ctList, err := svc.Frame(ctx, camID, 240)
	if err != nil {
		t.Fatalf("Frame(240) from disk failed: %v", err)
	}
	if ctList != "image/jpeg" || !isJPEG(frameList) {
		t.Fatalf("unexpected compact frame: ct=%q jpeg=%v", ctList, isJPEG(frameList))
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(frameList))
	if err != nil || cfg.Width != 240 {
		t.Fatalf("compact width = %d (err=%v), want 240", cfg.Width, err)
	}
}

func TestShouldTryHTTPPreview(t *testing.T) {
	cases := []struct {
		ip   string
		want bool
	}{
		{"", false},
		{"192.168.1.75", true},
		{"198.51.100.10", true},
		{"192.168.1.75:80", true},
		{"192.168.1.75:8080", true},
		{"198.51.100.10:42554", false},
		{"cam.example.com:11554", false},
	}
	for _, tc := range cases {
		if got := shouldTryHTTPPreview(tc.ip); got != tc.want {
			t.Errorf("shouldTryHTTPPreview(%q) = %v, want %v", tc.ip, got, tc.want)
		}
	}
}
