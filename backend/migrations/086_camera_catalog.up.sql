-- Справочник производителей и моделей камер.
--
-- Хранит параметры подключения (формат, шаблоны RTSP main/sub, порт по умолчанию,
-- способ мониторинга, доступность и порты SSH/Web), чтобы при добавлении новой
-- камеры достаточно было выбрать производителя/модель и ввести адрес, порт и логин/пароль.

CREATE TABLE IF NOT EXISTS camera_vendors (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code               VARCHAR(64) UNIQUE NOT NULL,
    name               VARCHAR(120) NOT NULL,
    connection_format  VARCHAR(32) NOT NULL DEFAULT 'rtsp',
    rtsp_main_template TEXT NOT NULL DEFAULT '',
    rtsp_sub_template  TEXT NOT NULL DEFAULT '',
    rtsp_default_port  INT NOT NULL DEFAULT 554,
    default_username   VARCHAR(120) NOT NULL DEFAULT '',
    default_channel    INT NOT NULL DEFAULT 1,
    monitor_method     VARCHAR(32) NOT NULL DEFAULT 'rtsp_tcp',
    supports_ssh       BOOLEAN NOT NULL DEFAULT false,
    ssh_port           INT NOT NULL DEFAULT 22,
    supports_web       BOOLEAN NOT NULL DEFAULT true,
    web_protocol       VARCHAR(10) NOT NULL DEFAULT 'http',
    web_port           INT NOT NULL DEFAULT 80,
    web_path           VARCHAR(255) NOT NULL DEFAULT '/',
    notes              TEXT NOT NULL DEFAULT '',
    is_system          BOOLEAN NOT NULL DEFAULT false,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS camera_models (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vendor_id          UUID NOT NULL REFERENCES camera_vendors(id) ON DELETE CASCADE,
    name               VARCHAR(160) NOT NULL,
    -- Пустые/NULL значения наследуются от производителя.
    connection_format  VARCHAR(32) NOT NULL DEFAULT '',
    rtsp_main_template TEXT NOT NULL DEFAULT '',
    rtsp_sub_template  TEXT NOT NULL DEFAULT '',
    rtsp_default_port  INT,
    default_username   VARCHAR(120) NOT NULL DEFAULT '',
    default_channel    INT,
    monitor_method     VARCHAR(32) NOT NULL DEFAULT '',
    supports_ssh       BOOLEAN,
    ssh_port           INT,
    supports_web       BOOLEAN,
    web_protocol       VARCHAR(10) NOT NULL DEFAULT '',
    web_port           INT,
    web_path           VARCHAR(255) NOT NULL DEFAULT '',
    notes              TEXT NOT NULL DEFAULT '',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (vendor_id, name)
);

CREATE INDEX IF NOT EXISTS idx_camera_models_vendor ON camera_models(vendor_id);

-- Базовые производители с проверенными шаблонами RTSP, способами мониторинга и портами.
INSERT INTO camera_vendors (
    code, name, connection_format,
    rtsp_main_template, rtsp_sub_template, rtsp_default_port,
    default_username, default_channel, monitor_method,
    supports_ssh, ssh_port, supports_web, web_protocol, web_port, web_path,
    notes, is_system
) VALUES
    (
        'openipc', 'OpenIPC', 'openipc',
        'rtsp://{auth}{host}:{port}/stream=0',
        'rtsp://{auth}{host}:{port}/stream=1',
        554, 'root', 1, 'openipc_http',
        true, 22, true, 'http', 80, '/',
        'Прошивка OpenIPC (Majestic): управление по HTTP API и SSH.',
        true
    ),
    (
        'hikvision', 'Hikvision', 'isapi',
        'rtsp://{auth}{host}:{port}/Streaming/Channels/{channel}01',
        'rtsp://{auth}{host}:{port}/Streaming/Channels/{channel}02',
        554, 'admin', 1, 'isapi',
        false, 22, true, 'http', 80, '/',
        'Hikvision / HiWatch / OEM на базе ISAPI.',
        true
    ),
    (
        'dahua', 'Dahua', 'onvif',
        'rtsp://{auth}{host}:{port}/cam/realmonitor?channel={channel}&subtype=0',
        'rtsp://{auth}{host}:{port}/cam/realmonitor?channel={channel}&subtype=1',
        554, 'admin', 1, 'onvif',
        false, 22, true, 'http', 80, '/',
        'Dahua и совместимые OEM-камеры.',
        true
    ),
    (
        'vivotek', 'Vivotek', 'onvif',
        'rtsp://{auth}{host}:{port}/live.sdp',
        'rtsp://{auth}{host}:{port}/live2.sdp',
        554, 'root', 1, 'onvif',
        false, 22, true, 'http', 80, '/',
        'Камеры Vivotek (ONVIF / streaming_server).',
        true
    ),
    (
        'beward', 'Beward', 'http_api',
        'rtsp://{auth}{host}:{port}/av0_0',
        'rtsp://{auth}{host}:{port}/av0_1',
        554, 'admin', 1, 'http_api',
        false, 22, true, 'http', 80, '/',
        'Камеры и домофоны Beward.',
        true
    ),
    (
        'axis', 'Axis', 'onvif',
        'rtsp://{auth}{host}:{port}/axis-media/media.amp',
        'rtsp://{auth}{host}:{port}/axis-media/media.amp?resolution=640x360',
        554, 'root', 1, 'onvif',
        false, 22, true, 'http', 80, '/',
        'Камеры Axis (VAPIX / ONVIF).',
        true
    ),
    (
        'uniview', 'Uniview (UNV)', 'onvif',
        'rtsp://{auth}{host}:{port}/unicast/c{channel}/s0/live',
        'rtsp://{auth}{host}:{port}/unicast/c{channel}/s1/live',
        554, 'admin', 1, 'onvif',
        false, 22, true, 'http', 80, '/',
        'Камеры Uniview.',
        true
    ),
    (
        'reolink', 'Reolink', 'onvif',
        'rtsp://{auth}{host}:{port}/h264Preview_0{channel}_main',
        'rtsp://{auth}{host}:{port}/h264Preview_0{channel}_sub',
        554, 'admin', 1, 'onvif',
        false, 22, true, 'http', 80, '/',
        'Камеры Reolink.',
        true
    ),
    (
        'xiongmai', 'Xiongmai (XM)', 'rtsp',
        'rtsp://{host}:{port}/user={user}&password={password}&channel={channel}&stream=0.sdp?',
        'rtsp://{host}:{port}/user={user}&password={password}&channel={channel}&stream=1.sdp?',
        554, 'admin', 1, 'rtsp_tcp',
        false, 22, true, 'http', 80, '/',
        'Модули Xiongmai / Sofia с передачей логина и пароля в пути потока.',
        true
    )
ON CONFLICT (code) DO NOTHING;
