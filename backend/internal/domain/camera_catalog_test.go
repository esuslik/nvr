package domain

import "testing"

func TestRenderRTSPTemplate(t *testing.T) {
	// OpenIPC / Hikvision с {auth} и спецсимволом в пароле.
	got := RenderRTSPTemplate("rtsp://{auth}{host}:{port}/Streaming/Channels/{channel}01", RTSPTemplateParams{
		Host:     "192.168.1.50",
		Port:     11554,
		Username: "admin",
		Password: "p@ss!word",
		Channel:  2,
	})
	want := "rtsp://admin:p%40ss%21word@192.168.1.50:11554/Streaming/Channels/201"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}

	// Без учётных данных {auth} исчезает чисто, без «:@».
	gotNoAuth := RenderRTSPTemplate("rtsp://{auth}{host}:{port}/stream=0", RTSPTemplateParams{
		Host: "10.0.0.5",
	})
	wantNoAuth := "rtsp://10.0.0.5:554/stream=0"
	if gotNoAuth != wantNoAuth {
		t.Fatalf("got %q, want %q", gotNoAuth, wantNoAuth)
	}

	// Явный шаблон {user}:{password}@ при пустых кредах очищается.
	gotExplicit := RenderRTSPTemplate("rtsp://{user}:{password}@{host}:{port}/live", RTSPTemplateParams{
		Host: "10.0.0.6",
		Port: 8554,
	})
	wantExplicit := "rtsp://10.0.0.6:8554/live"
	if gotExplicit != wantExplicit {
		t.Fatalf("got %q, want %q", gotExplicit, wantExplicit)
	}

	// Xiongmai с кредами в query-части.
	gotXM := RenderRTSPTemplate("rtsp://{host}:{port}/user={user}&password={password}&channel={channel}&stream=0.sdp?", RTSPTemplateParams{
		Host:     "cam.example",
		Port:     13554,
		Username: "admin",
		Password: "secret!",
		Channel:  1,
	})
	wantXM := "rtsp://cam.example:13554/user=admin&password=secret%21&channel=1&stream=0.sdp?"
	if gotXM != wantXM {
		t.Fatalf("got %q, want %q", gotXM, wantXM)
	}
}

func TestMergeCameraProfile(t *testing.T) {
	vendor := CameraCatalogVendor{
		ConnectionFormat: ConnFormatISAPI,
		RTSPMainTemplate: "rtsp://{auth}{host}:{port}/Streaming/Channels/{channel}01",
		RTSPSubTemplate:  "rtsp://{auth}{host}:{port}/Streaming/Channels/{channel}02",
		RTSPDefaultPort:  554,
		DefaultUsername:  "admin",
		DefaultChannel:   1,
		MonitorMethod:    MonitorISAPI,
		SupportsSSH:      false,
		SSHPort:          22,
		SupportsWeb:      true,
		WebProtocol:      "http",
		WebPort:          80,
		WebPath:          "/",
	}
	port := 8554
	ssh := true
	sshPort := 2222
	model := CameraCatalogModel{
		RTSPDefaultPort: &port,
		SupportsSSH:     &ssh,
		SSHPort:         &sshPort,
	}
	eff := MergeCameraProfile(vendor, model)
	if eff.RTSPDefaultPort != 8554 || !eff.SupportsSSH || eff.SSHPort != 2222 {
		t.Fatalf("model overrides not applied: %+v", eff)
	}
	if eff.RTSPMainTemplate != vendor.RTSPMainTemplate || eff.MonitorMethod != MonitorISAPI || eff.WebPort != 80 {
		t.Fatalf("vendor defaults not inherited: %+v", eff)
	}
}
