-- +goose Up
-- Who created the group; only they can change its destination. NULL for groups made
-- before this column existed: the first member to set a destination claims them.
ALTER TABLE groups ADD COLUMN created_by UUID;

-- +goose Down
ALTER TABLE groups DROP COLUMN IF EXISTS created_by;
