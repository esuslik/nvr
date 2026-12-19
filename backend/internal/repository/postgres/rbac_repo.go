package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/nvr/backend/internal/domain"
)

var (
	ErrRoleSlugTaken   = errors.New("роль с таким кодом уже существует")
	ErrRoleNotFound    = errors.New("роль не найдена")
	ErrRoleInUse       = errors.New("роль используется пользователями или группами")
	ErrRoleSystem      = errors.New("системную роль нельзя удалить")
	ErrUserGroupNameTaken = errors.New("группа пользователей с таким названием уже существует")
	ErrUserGroupNotFound  = errors.New("группа пользователей не найдена")
)

func permsAnyToBool(raw []byte) map[string]bool {
	out := map[string]bool{}
	if len(raw) == 0 {
		return out
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		return out
	}
	for _, perm := range domain.AllPermissions {
		if v, ok := m[perm].(bool); ok && v {
			out[perm] = true
		}
	}
	return out
}

// ListRoles возвращает все роли (системные и пользовательские) с количеством
// назначений пользователям и группам.
func (r *UserRepo) ListRoles(ctx context.Context) ([]domain.RoleDefinition, error) {
	rows, err := r.db.Query(ctx, `
		SELECT ro.slug, ro.name, ro.description, ro.permissions, ro.is_system, ro.is_admin,
		       COALESCE((SELECT count(*) FROM users u WHERE u.role = ro.slug), 0),
		       COALESCE((SELECT count(*) FROM user_group_roles ugr WHERE ugr.role_slug = ro.slug), 0)
		FROM roles ro
		ORDER BY ro.is_system DESC,
		         CASE ro.slug
		             WHEN 'admin' THEN 1
		             WHEN 'dispatcher' THEN 2
		             WHEN 'operator' THEN 3
		             WHEN 'viewer' THEN 4
		             ELSE 100
		         END,
		         ro.name ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var result []domain.RoleDefinition
	for rows.Next() {
		var rd domain.RoleDefinition
		var perms []byte
		if err := rows.Scan(
			&rd.Slug, &rd.Name, &rd.Description, &perms,
			&rd.IsSystem, &rd.IsAdmin, &rd.UserCount, &rd.GroupCount,
		); err != nil {
			return nil, err
		}
		rd.Permissions = permsAnyToBool(perms)
		result = append(result, rd)
	}
	return result, rows.Err()
}

// GetRole возвращает роль по её коду.
func (r *UserRepo) GetRole(ctx context.Context, slug string) (*domain.RoleDefinition, error) {
	var rd domain.RoleDefinition
	var perms []byte
	err := r.db.QueryRow(ctx, `
		SELECT ro.slug, ro.name, ro.description, ro.permissions, ro.is_system, ro.is_admin,
		       COALESCE((SELECT count(*) FROM users u WHERE u.role = ro.slug), 0),
		       COALESCE((SELECT count(*) FROM user_group_roles ugr WHERE ugr.role_slug = ro.slug), 0)
		FROM roles ro
		WHERE ro.slug = $1
	`, slug).Scan(
		&rd.Slug, &rd.Name, &rd.Description, &perms,
		&rd.IsSystem, &rd.IsAdmin, &rd.UserCount, &rd.GroupCount,
	)
	if err != nil {
		return nil, ErrRoleNotFound
	}
	rd.Permissions = permsAnyToBool(perms)
	return &rd, nil
}

// CreateRole добавляет пользовательскую роль.
func (r *UserRepo) CreateRole(ctx context.Context, rd *domain.RoleDefinition) error {
	clean := domain.SanitizePermissions(rd.Permissions)
	perms, err := json.Marshal(clean)
	if err != nil {
		return err
	}
	_, err = r.db.Exec(ctx, `
		INSERT INTO roles (slug, name, description, permissions, is_system, is_admin)
		VALUES ($1, $2, $3, $4, false, false)
	`, rd.Slug, rd.Name, rd.Description, perms)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return ErrRoleSlugTaken
	}
	return err
}

// UpdateRole обновляет название, описание и права роли. Для системной роли
// с полным доступом (admin) список прав остаётся пустым намеренно.
func (r *UserRepo) UpdateRole(ctx context.Context, rd *domain.RoleDefinition) error {
	clean := map[string]any{}
	if !rd.IsAdmin {
		clean = domain.SanitizePermissions(rd.Permissions)
	}
	perms, err := json.Marshal(clean)
	if err != nil {
		return err
	}
	tag, err := r.db.Exec(ctx, `
		UPDATE roles
		SET name = $2, description = $3, permissions = $4, updated_at = now()
		WHERE slug = $1
	`, rd.Slug, rd.Name, rd.Description, perms)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrRoleNotFound
	}
	return nil
}

// DeleteRole удаляет пользовательскую роль, если она не назначена ни одному
// пользователю и ни одной группе.
func (r *UserRepo) DeleteRole(ctx context.Context, slug string) error {
	rd, err := r.GetRole(ctx, slug)
	if err != nil {
		return err
	}
	if rd.IsSystem {
		return ErrRoleSystem
	}
	if rd.UserCount > 0 || rd.GroupCount > 0 {
		return fmt.Errorf("%w (пользователей: %d, групп: %d)", ErrRoleInUse, rd.UserCount, rd.GroupCount)
	}
	_, err = r.db.Exec(ctx, `DELETE FROM roles WHERE slug = $1 AND is_system = false`, slug)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23503" {
		return ErrRoleInUse
	}
	return err
}

// ListUserGroups возвращает все группы пользователей вместе с их ролями,
// составом участников и объединённым набором прав от назначенных ролей.
func (r *UserRepo) ListUserGroups(ctx context.Context) ([]domain.UserGroup, error) {
	rolesList, err := r.ListRoles(ctx)
	if err != nil {
		return nil, err
	}
	roleMap := make(map[string]domain.RoleDefinition, len(rolesList))
	for _, ro := range rolesList {
		roleMap[ro.Slug] = ro
	}

	rows, err := r.db.Query(ctx, `
		SELECT g.id, g.name, g.description,
		       COALESCE(ARRAY(SELECT role_slug FROM user_group_roles WHERE group_id = g.id ORDER BY role_slug), '{}'),
		       COALESCE(ARRAY(SELECT user_id::text FROM user_group_members WHERE group_id = g.id ORDER BY user_id), '{}')
		FROM user_groups g
		ORDER BY g.name ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var result []domain.UserGroup
	for rows.Next() {
		var g domain.UserGroup
		var id uuid.UUID
		if err := rows.Scan(&id, &g.Name, &g.Description, &g.RoleSlugs, &g.UserIDs); err != nil {
			return nil, err
		}
		g.ID = id.String()
		g.MemberCount = len(g.UserIDs)
		permSet := map[string]struct{}{}
		for _, slug := range g.RoleSlugs {
			rd, ok := roleMap[slug]
			if !ok {
				continue
			}
			if rd.IsAdmin {
				g.HasAdminRole = true
				for _, p := range domain.AllPermissions {
					permSet[p] = struct{}{}
				}
				break
			}
			for p, granted := range rd.Permissions {
				if granted {
					permSet[p] = struct{}{}
				}
			}
		}
		g.EffectivePermissions = make([]string, 0, len(permSet))
		for p := range permSet {
			g.EffectivePermissions = append(g.EffectivePermissions, p)
		}
		sort.Strings(g.EffectivePermissions)
		result = append(result, g)
	}
	return result, rows.Err()
}

// CreateUserGroup создаёт группу пользователей с указанными ролями и участниками.
func (r *UserRepo) CreateUserGroup(
	ctx context.Context,
	name, description string,
	roleSlugs []string,
	userIDs []uuid.UUID,
) (uuid.UUID, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)

	var id uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO user_groups (name, description) VALUES ($1, $2) RETURNING id
	`, name, description).Scan(&id)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return uuid.Nil, ErrUserGroupNameTaken
		}
		return uuid.Nil, err
	}

	if err := replaceGroupRolesTx(ctx, tx, id, roleSlugs); err != nil {
		return uuid.Nil, err
	}
	if err := replaceGroupMembersTx(ctx, tx, id, userIDs); err != nil {
		return uuid.Nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return uuid.Nil, err
	}
	return id, nil
}

// UpdateUserGroup обновляет группу, её роли и состав участников.
func (r *UserRepo) UpdateUserGroup(
	ctx context.Context,
	id uuid.UUID,
	name, description string,
	roleSlugs *[]string,
	userIDs *[]uuid.UUID,
) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx, `
		UPDATE user_groups SET name = $2, description = $3, updated_at = now()
		WHERE id = $1
	`, id, name, description)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return ErrUserGroupNameTaken
		}
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrUserGroupNotFound
	}

	if roleSlugs != nil {
		if err := replaceGroupRolesTx(ctx, tx, id, *roleSlugs); err != nil {
			return err
		}
	}
	if userIDs != nil {
		if err := replaceGroupMembersTx(ctx, tx, id, *userIDs); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// DeleteUserGroup удаляет группу пользователей. Связи с ролями и участниками уходят каскадом.
func (r *UserRepo) DeleteUserGroup(ctx context.Context, id uuid.UUID) error {
	tag, err := r.db.Exec(ctx, `DELETE FROM user_groups WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrUserGroupNotFound
	}
	return nil
}

type execer interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
}

func replaceGroupRolesTx(ctx context.Context, tx execer, groupID uuid.UUID, roleSlugs []string) error {
	if _, err := tx.Exec(ctx, `DELETE FROM user_group_roles WHERE group_id = $1`, groupID); err != nil {
		return err
	}
	if len(roleSlugs) == 0 {
		return nil
	}
	// JOIN с roles отсекает несуществующие коды ролей без ошибки внешнего ключа.
	_, err := tx.Exec(ctx, `
		INSERT INTO user_group_roles (group_id, role_slug)
		SELECT $1, r.slug FROM roles r WHERE r.slug = ANY($2::varchar[])
		ON CONFLICT DO NOTHING
	`, groupID, roleSlugs)
	return err
}

func replaceGroupMembersTx(ctx context.Context, tx execer, groupID uuid.UUID, userIDs []uuid.UUID) error {
	if _, err := tx.Exec(ctx, `DELETE FROM user_group_members WHERE group_id = $1`, groupID); err != nil {
		return err
	}
	if len(userIDs) == 0 {
		return nil
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO user_group_members (group_id, user_id)
		SELECT $1, u.id FROM users u WHERE u.id = ANY($2::uuid[])
		ON CONFLICT DO NOTHING
	`, groupID, userIDs)
	return err
}

// SetUserGroups заменяет список групп, в которых состоит пользователь.
func (r *UserRepo) SetUserGroups(ctx context.Context, userID uuid.UUID, groupIDs []uuid.UUID) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `DELETE FROM user_group_members WHERE user_id = $1`, userID); err != nil {
		return err
	}
	if len(groupIDs) > 0 {
		if _, err := tx.Exec(ctx, `
			INSERT INTO user_group_members (group_id, user_id)
			SELECT g.id, $1 FROM user_groups g WHERE g.id = ANY($2::uuid[])
			ON CONFLICT DO NOTHING
		`, userID, groupIDs); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// ListAllUserGroupIDs возвращает карту userID -> список ID его групп за один запрос.
func (r *UserRepo) ListAllUserGroupIDs(ctx context.Context) (map[uuid.UUID][]uuid.UUID, error) {
	rows, err := r.db.Query(ctx, `SELECT user_id, group_id FROM user_group_members ORDER BY user_id, group_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := map[uuid.UUID][]uuid.UUID{}
	for rows.Next() {
		var uid, gid uuid.UUID
		if err := rows.Scan(&uid, &gid); err != nil {
			return nil, err
		}
		out[uid] = append(out[uid], gid)
	}
	return out, rows.Err()
}

// ResolveUserGroupPermissions вычисляет объединённые права пользователя из всех
// ролей групп, в которые он входит. Возвращает карту разрешённых прав, признак
// административной роли и список ID его групп.
func (r *UserRepo) ResolveUserGroupPermissions(
	ctx context.Context,
	userID uuid.UUID,
) (map[string]any, bool, []uuid.UUID, error) {
	gRows, err := r.db.Query(ctx, `
		SELECT group_id FROM user_group_members WHERE user_id = $1 ORDER BY group_id
	`, userID)
	if err != nil {
		return nil, false, nil, err
	}
	defer gRows.Close()

	var groupIDs []uuid.UUID
	for gRows.Next() {
		var gid uuid.UUID
		if err := gRows.Scan(&gid); err != nil {
			return nil, false, nil, err
		}
		groupIDs = append(groupIDs, gid)
	}
	if err := gRows.Err(); err != nil {
		return nil, false, nil, err
	}
	if len(groupIDs) == 0 {
		return map[string]any{}, false, groupIDs, nil
	}

	rRows, err := r.db.Query(ctx, `
		SELECT DISTINCT ro.permissions, ro.is_admin
		FROM user_group_roles ugr
		JOIN roles ro ON ro.slug = ugr.role_slug
		WHERE ugr.group_id = ANY($1::uuid[])
	`, groupIDs)
	if err != nil {
		return nil, false, groupIDs, err
	}
	defer rRows.Close()

	resolved := map[string]any{}
	isAdmin := false
	for rRows.Next() {
		var perms []byte
		var admin bool
		if err := rRows.Scan(&perms, &admin); err != nil {
			return nil, false, groupIDs, err
		}
		if admin {
			isAdmin = true
			continue
		}
		for p, granted := range permsAnyToBool(perms) {
			if granted {
				resolved[p] = true
			}
		}
	}
	return resolved, isAdmin, groupIDs, rRows.Err()
}
