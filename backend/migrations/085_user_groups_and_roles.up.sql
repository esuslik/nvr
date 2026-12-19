-- Роли пользователей, группы пользователей и выбор источника прав.
--
-- Встроенные роли (admin, dispatcher, operator, viewer) помечаются is_system = true:
-- их названия, описания и права можно редактировать (кроме полного доступа у admin),
-- но удалять нельзя. Пользовательские роли можно создавать, менять и удалять,
-- пока они не назначены ни одному пользователю или группе.

ALTER TABLE users ALTER COLUMN role TYPE VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions_mode VARCHAR(20) NOT NULL DEFAULT 'individual';

CREATE TABLE IF NOT EXISTS roles (
    slug        VARCHAR(64) PRIMARY KEY,
    name        VARCHAR(120) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    permissions JSONB NOT NULL DEFAULT '{}',
    is_system   BOOLEAN NOT NULL DEFAULT false,
    is_admin    BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO roles (slug, name, description, permissions, is_system, is_admin) VALUES
    ('admin', 'Администратор', 'Полный доступ ко всем разделам и настройкам сервера', '{}'::jsonb, true, true),
    ('dispatcher', 'Диспетчер', 'Наблюдение за объектом, охрана, домофония и управление проходами',
     '{"cameras.view":true,"archive.view":true,"plans.view":true,"acs.view":true,"acs.open":true,"security.view":true,"security.control":true,"sip.view":true}'::jsonb,
     true, false),
    ('operator', 'Оператор', 'Наблюдение, поворот камер (PTZ), звук, события, охрана и СКУД',
     '{"cameras.view":true,"ptz.control":true,"audio.listen":true,"audio.talk":true,"archive.view":true,"events.view":true,"acs.view":true,"plans.view":true,"sip.view":true,"security.view":true,"security.control":true}'::jsonb,
     true, false),
    ('viewer', 'Наблюдатель', 'Только просмотр камер, архива и планов помещений',
     '{"cameras.view":true,"archive.view":true,"plans.view":true}'::jsonb,
     true, false)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS user_groups (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(120) UNIQUE NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_group_roles (
    group_id  UUID NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
    role_slug VARCHAR(64) NOT NULL REFERENCES roles(slug) ON DELETE RESTRICT,
    PRIMARY KEY (group_id, role_slug)
);

CREATE TABLE IF NOT EXISTS user_group_members (
    group_id UUID NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
    user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_user_group_roles_role ON user_group_roles(role_slug);
CREATE INDEX IF NOT EXISTS idx_user_group_members_user ON user_group_members(user_id);
