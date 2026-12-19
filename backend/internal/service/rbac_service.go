package service

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/nvr/backend/internal/domain"
	"github.com/nvr/backend/internal/repository/postgres"
)

// roleSlugPattern — допустимый код роли (латиница в нижнем регистре, цифры, `_`, `-`).
var roleSlugPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{1,63}$`)

// RoleRequest — создание или изменение роли.
type RoleRequest struct {
	Slug        string          `json:"slug"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Permissions map[string]bool `json:"permissions"`
}

// UserGroupRequest — создание или изменение группы пользователей.
type UserGroupRequest struct {
	Name        string      `json:"name"`
	Description string      `json:"description"`
	RoleSlugs   []string    `json:"role_slugs"`
	UserIDs     []uuid.UUID `json:"user_ids"`
}

// hydrateUser вычисляет группы и итоговые права для одного пользователя.
func (s *UserService) hydrateUser(ctx context.Context, user *domain.User) error {
	if user == nil {
		return nil
	}
	if user.PermissionsMode == "" {
		user.PermissionsMode = domain.PermissionsModeIndividual
	}
	resolved, isAdmin, groupIDs, err := s.repo.ResolveUserGroupPermissions(ctx, user.ID)
	if err != nil {
		return err
	}
	user.GroupIDs = groupIDs
	if user.PermissionsMode == domain.PermissionsModeGroup {
		user.ResolvedPermissions = resolved
		user.ResolvedAdmin = isAdmin
	} else {
		user.ResolvedPermissions = nil
		user.ResolvedAdmin = false
	}
	user.EffectivePerms = user.EffectivePermissions()
	return nil
}

// hydrateUsers заполняет группы и итоговые права для списка пользователей за
// константное число запросов к базе (без N+1).
func (s *UserService) hydrateUsers(ctx context.Context, users []domain.User) error {
	if len(users) == 0 {
		return nil
	}
	userGroupsMap, err := s.repo.ListAllUserGroupIDs(ctx)
	if err != nil {
		return err
	}
	groups, err := s.repo.ListUserGroups(ctx)
	if err != nil {
		return err
	}
	groupByID := make(map[string]domain.UserGroup, len(groups))
	for _, g := range groups {
		groupByID[g.ID] = g
	}

	for i := range users {
		u := &users[i]
		if u.PermissionsMode == "" {
			u.PermissionsMode = domain.PermissionsModeIndividual
		}
		gids := userGroupsMap[u.ID]
		u.GroupIDs = gids
		if u.PermissionsMode == domain.PermissionsModeGroup {
			resolved := map[string]any{}
			isAdmin := false
			for _, gid := range gids {
				g, ok := groupByID[gid.String()]
				if !ok {
					continue
				}
				if g.HasAdminRole {
					isAdmin = true
					continue
				}
				for _, p := range g.EffectivePermissions {
					resolved[p] = true
				}
			}
			u.ResolvedPermissions = resolved
			u.ResolvedAdmin = isAdmin
		} else {
			u.ResolvedPermissions = nil
			u.ResolvedAdmin = false
		}
		u.EffectivePerms = u.EffectivePermissions()
	}
	return nil
}

// ListRoles возвращает все роли из БД.
func (s *UserService) ListRoles(ctx context.Context) ([]domain.RoleDefinition, error) {
	roles, err := s.repo.ListRoles(ctx)
	if err != nil {
		return nil, err
	}
	if roles == nil {
		roles = []domain.RoleDefinition{}
	}
	return roles, nil
}

// CreateRole создаёт пользовательскую роль.
func (s *UserService) CreateRole(ctx context.Context, req RoleRequest) (*domain.RoleDefinition, error) {
	slug := strings.ToLower(strings.TrimSpace(req.Slug))
	if !roleSlugPattern.MatchString(slug) {
		return nil, errors.New("код роли: 2–64 символа (строчная латиница, цифры, дефис или подчёркивание)")
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, errors.New("укажите название роли")
	}
	if len([]rune(name)) > 120 {
		return nil, errors.New("название роли длиннее 120 символов")
	}
	clean := map[string]bool{}
	for _, perm := range domain.AllPermissions {
		if req.Permissions[perm] {
			clean[perm] = true
		}
	}
	rd := &domain.RoleDefinition{
		Slug:        slug,
		Name:        name,
		Description: strings.TrimSpace(req.Description),
		Permissions: clean,
	}
	if err := s.repo.CreateRole(ctx, rd); err != nil {
		return nil, err
	}
	s.InvalidateCache()
	return s.repo.GetRole(ctx, slug)
}

// UpdateRole редактирует существующую роль. У admin сохраняется полный доступ.
func (s *UserService) UpdateRole(ctx context.Context, slug string, req RoleRequest) (*domain.RoleDefinition, error) {
	existing, err := s.repo.GetRole(ctx, slug)
	if err != nil {
		return nil, err
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, errors.New("укажите название роли")
	}
	if len([]rune(name)) > 120 {
		return nil, errors.New("название роли длиннее 120 символов")
	}
	existing.Name = name
	existing.Description = strings.TrimSpace(req.Description)
	if !existing.IsAdmin {
		clean := map[string]bool{}
		for _, perm := range domain.AllPermissions {
			if req.Permissions[perm] {
				clean[perm] = true
			}
		}
		existing.Permissions = clean
	}
	if err := s.repo.UpdateRole(ctx, existing); err != nil {
		return nil, err
	}
	s.InvalidateCache()
	return s.repo.GetRole(ctx, slug)
}

// DeleteRole удаляет пользовательскую роль, если она нигде не используется.
func (s *UserService) DeleteRole(ctx context.Context, slug string) error {
	if err := s.repo.DeleteRole(ctx, slug); err != nil {
		return err
	}
	s.InvalidateCache()
	return nil
}

// ListUserGroups возвращает все группы пользователей.
func (s *UserService) ListUserGroups(ctx context.Context) ([]domain.UserGroup, error) {
	groups, err := s.repo.ListUserGroups(ctx)
	if err != nil {
		return nil, err
	}
	if groups == nil {
		groups = []domain.UserGroup{}
	}
	return groups, nil
}

// CreateUserGroup создаёт группу пользователей.
func (s *UserService) CreateUserGroup(ctx context.Context, req UserGroupRequest) (*domain.UserGroup, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, errors.New("укажите название группы")
	}
	if len([]rune(name)) > 120 {
		return nil, errors.New("название группы длиннее 120 символов")
	}
	id, err := s.repo.CreateUserGroup(ctx, name, strings.TrimSpace(req.Description), req.RoleSlugs, req.UserIDs)
	if err != nil {
		return nil, err
	}
	s.InvalidateCache()
	return s.findUserGroup(ctx, id.String())
}

// UpdateUserGroup обновляет группу пользователей, её роли и состав.
func (s *UserService) UpdateUserGroup(ctx context.Context, id uuid.UUID, req UserGroupRequest) (*domain.UserGroup, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, errors.New("укажите название группы")
	}
	if len([]rune(name)) > 120 {
		return nil, errors.New("название группы длиннее 120 символов")
	}
	roles := req.RoleSlugs
	if roles == nil {
		roles = []string{}
	}
	users := req.UserIDs
	if users == nil {
		users = []uuid.UUID{}
	}
	if err := s.repo.UpdateUserGroup(ctx, id, name, strings.TrimSpace(req.Description), &roles, &users); err != nil {
		return nil, err
	}
	s.InvalidateCache()
	return s.findUserGroup(ctx, id.String())
}

// DeleteUserGroup удаляет группу пользователей.
func (s *UserService) DeleteUserGroup(ctx context.Context, id uuid.UUID) error {
	if err := s.repo.DeleteUserGroup(ctx, id); err != nil {
		return err
	}
	s.InvalidateCache()
	return nil
}

func (s *UserService) findUserGroup(ctx context.Context, id string) (*domain.UserGroup, error) {
	groups, err := s.repo.ListUserGroups(ctx)
	if err != nil {
		return nil, err
	}
	for i := range groups {
		if groups[i].ID == id {
			return &groups[i], nil
		}
	}
	return nil, postgres.ErrUserGroupNotFound
}
