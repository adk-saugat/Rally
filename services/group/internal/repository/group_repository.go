package repository

import (
	"context"
	"errors"
	"time"

	"github.com/adk-saugat/rally/shared/types"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type GroupRepository interface {
	// CreateGroup stores the group, its creator's membership, and its destination together.
	CreateGroup(ctx context.Context, group *types.Group, creatorUserID string, destination *types.Destination) error
	GetGroupByInviteCode(ctx context.Context, inviteCode string) (*types.Group, error)
	JoinGroup(ctx context.Context, groupID, userID string) error
	ListMembers(ctx context.Context, groupID string) ([]*types.User, error)
	IsMember(ctx context.Context, groupID, userID string) (bool, error)
	LeaveGroup(ctx context.Context, groupID, userID string) error
	// GetDestination returns nil when the group has no destination.
	GetDestination(ctx context.Context, groupID string) (*types.Destination, error)
	SetDestination(ctx context.Context, groupID string, destination *types.Destination) error
	// Creator returns who created the group, or "" for groups made before it was recorded.
	Creator(ctx context.Context, groupID string) (string, error)
	// ClaimCreator records userID as creator if none is recorded yet.
	ClaimCreator(ctx context.Context, groupID, userID string) error
}

type groupRepository struct {
	pool *pgxpool.Pool
}

func NewGroupRepository(pool *pgxpool.Pool) GroupRepository {
	return &groupRepository{pool: pool}
}

func Connect(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}

func (repo *groupRepository) CreateGroup(ctx context.Context, group *types.Group, creatorUserID string, destination *types.Destination) error {
	transaction, err := repo.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer transaction.Rollback(ctx)

	err = transaction.QueryRow(ctx,
		"INSERT INTO groups (name, invite_code, created_by) VALUES ($1, $2, $3) RETURNING id",
		group.Name, group.InviteCode, creatorUserID).Scan(&group.ID)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "groups_invite_code_key" {
			return types.ErrInviteCodeTaken
		}
		return err
	}

	_, err = transaction.Exec(ctx,
		"INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)",
		group.ID, creatorUserID)
	if err != nil {
		return err
	}

	var updatedAt time.Time
	err = transaction.QueryRow(ctx, `
		INSERT INTO group_destinations (group_id, name, latitude, longitude, set_by)
		VALUES ($1, $2, $3, $4, $5) RETURNING updated_at`,
		group.ID, destination.Name, destination.Latitude, destination.Longitude, creatorUserID).Scan(&updatedAt)
	if err != nil {
		return err
	}
	destination.SetByUserID = creatorUserID
	destination.UpdatedAtUnixMs = updatedAt.UnixMilli()

	return transaction.Commit(ctx)
}

func (repo *groupRepository) GetGroupByInviteCode(ctx context.Context, inviteCode string) (*types.Group, error) {
	var group types.Group
	err := repo.pool.QueryRow(ctx,
		"SELECT id, name, invite_code FROM groups WHERE invite_code = $1",
		inviteCode).Scan(&group.ID, &group.Name, &group.InviteCode)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, types.ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &group, nil
}

func (repo *groupRepository) JoinGroup(ctx context.Context, groupID, userID string) error {
	_, err := repo.pool.Exec(ctx, "INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)", groupID, userID)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return types.ErrAlreadyMember
		}
		return err
	}
	return nil
}

func (repo *groupRepository) ListMembers(ctx context.Context, groupID string) ([]*types.User, error) {
	rows, err := repo.pool.Query(ctx, "SELECT user_id FROM group_members WHERE group_id = $1", groupID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	users := make([]*types.User, 0)
	for rows.Next() {
		var user types.User
		err := rows.Scan(&user.ID)
		if err != nil {
			return nil, err
		}
		users = append(users, &user)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return users, nil
}

func (repo *groupRepository) IsMember(ctx context.Context, groupID, userID string) (bool, error) {
	var exists bool
	err := repo.pool.QueryRow(ctx,
		"SELECT EXISTS (SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2)",
		groupID, userID).Scan(&exists)
	if err != nil {
		return false, err
	}
	return exists, nil
}

// LeaveGroup removes the membership and deletes the group once nobody is left,
// which also invalidates its invite code.
func (repo *groupRepository) LeaveGroup(ctx context.Context, groupID, userID string) error {
	transaction, err := repo.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer transaction.Rollback(ctx)

	result, err := transaction.Exec(ctx,
		"DELETE FROM group_members WHERE group_id = $1 AND user_id = $2",
		groupID, userID)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return types.ErrNotFound
	}

	_, err = transaction.Exec(ctx,
		"DELETE FROM groups WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = $1)",
		groupID)
	if err != nil {
		return err
	}

	return transaction.Commit(ctx)
}

func (repo *groupRepository) GetDestination(ctx context.Context, groupID string) (*types.Destination, error) {
	var destination types.Destination
	var updatedAt time.Time
	err := repo.pool.QueryRow(ctx,
		"SELECT name, latitude, longitude, set_by, updated_at FROM group_destinations WHERE group_id = $1",
		groupID).Scan(&destination.Name, &destination.Latitude, &destination.Longitude, &destination.SetByUserID, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	destination.UpdatedAtUnixMs = updatedAt.UnixMilli()
	return &destination, nil
}

func (repo *groupRepository) SetDestination(ctx context.Context, groupID string, destination *types.Destination) error {
	var updatedAt time.Time
	err := repo.pool.QueryRow(ctx, `
		INSERT INTO group_destinations (group_id, name, latitude, longitude, set_by, updated_at)
		VALUES ($1, $2, $3, $4, $5, now())
		ON CONFLICT (group_id) DO UPDATE SET
			name = EXCLUDED.name, latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude,
			set_by = EXCLUDED.set_by, updated_at = EXCLUDED.updated_at
		RETURNING updated_at`,
		groupID, destination.Name, destination.Latitude, destination.Longitude, destination.SetByUserID).Scan(&updatedAt)
	if err != nil {
		return err
	}
	destination.UpdatedAtUnixMs = updatedAt.UnixMilli()
	return nil
}

func (repo *groupRepository) Creator(ctx context.Context, groupID string) (string, error) {
	var creator *string
	err := repo.pool.QueryRow(ctx, "SELECT created_by::text FROM groups WHERE id = $1", groupID).Scan(&creator)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", types.ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if creator == nil {
		return "", nil
	}
	return *creator, nil
}

func (repo *groupRepository) ClaimCreator(ctx context.Context, groupID, userID string) error {
	_, err := repo.pool.Exec(ctx,
		"UPDATE groups SET created_by = $2 WHERE id = $1 AND created_by IS NULL", groupID, userID)
	return err
}
