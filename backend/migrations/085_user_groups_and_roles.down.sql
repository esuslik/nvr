DROP TABLE IF EXISTS user_group_members;
DROP TABLE IF EXISTS user_group_roles;
DROP TABLE IF EXISTS user_groups;
DROP TABLE IF EXISTS roles;
ALTER TABLE users DROP COLUMN IF EXISTS permissions_mode;
