package domain

import "testing"

func TestUserPermissionsMode(t *testing.T) {
	// В индивидуальном режиме права берутся из самой учётной записи.
	individual := &User{
		Role:            RoleViewer,
		PermissionsMode: PermissionsModeIndividual,
		Permissions:     map[string]any{PermCamerasView: true},
		ResolvedAdmin:   true, // Должно игнорироваться в индивидуальном режиме.
		ResolvedPermissions: map[string]any{
			PermUsersManage: true,
		},
	}
	if individual.IsAdmin() {
		t.Fatal("individual viewer must not become admin from group state")
	}
	if !individual.HasPermission(PermCamerasView) {
		t.Fatal("individual viewer should have cameras.view")
	}
	if individual.HasPermission(PermUsersManage) {
		t.Fatal("individual viewer must not inherit users.manage from resolved group permissions")
	}

	// В групповом режиме права вычисляются только из групп, даже если на самой
	// учётной записи ранее стояла роль admin или индивидуальные галочки.
	groupUser := &User{
		Role:            RoleAdmin,
		PermissionsMode: PermissionsModeGroup,
		Permissions:     map[string]any{PermSettingsManage: true},
		ResolvedPermissions: map[string]any{
			PermCamerasView: true,
			PermArchiveView: true,
		},
		ResolvedAdmin: false,
	}
	if groupUser.IsAdmin() {
		t.Fatal("group-mode user without admin group role must not be admin")
	}
	if !groupUser.HasPermission(PermCamerasView) || !groupUser.HasPermission(PermArchiveView) {
		t.Fatal("group-mode user should have permissions resolved from groups")
	}
	if groupUser.HasPermission(PermSettingsManage) {
		t.Fatal("group-mode user must not use stale individual permissions")
	}
	eff := groupUser.EffectivePermissions()
	if !eff[PermCamerasView] || eff[PermSettingsManage] {
		t.Fatalf("unexpected effective permissions: %#v", eff)
	}

	// Группа с ролью admin даёт полный доступ в групповом режиме.
	groupAdmin := &User{
		Role:            RoleViewer,
		PermissionsMode: PermissionsModeGroup,
		ResolvedAdmin:   true,
	}
	if !groupAdmin.IsAdmin() {
		t.Fatal("group-mode user in admin group should be admin")
	}
	if !groupAdmin.HasPermission(PermUsersManage) {
		t.Fatal("group admin should have users.manage")
	}
}
