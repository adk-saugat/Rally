package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
)

// A group's positions expire together once nobody in it has shared for this long.
const positionsTTL = 24 * time.Hour

type Position struct {
	Latitude        float64 `json:"latitude"`
	Longitude       float64 `json:"longitude"`
	TimestampUnixMs int64   `json:"timestamp_unix_ms"`
}

type PositionRepository interface {
	Set(ctx context.Context, groupID, userID string, position Position) error
	Get(ctx context.Context, groupID, userID string) (*Position, error)
	// List returns the last known position of every member of the group, keyed by user ID.
	List(ctx context.Context, groupID string) (map[string]Position, error)
}

type positionRepository struct {
	client *redis.Client
}

func NewPositionRepository(client *redis.Client) PositionRepository {
	return &positionRepository{client: client}
}

func Connect(ctx context.Context, redisURL string) (*redis.Client, error) {
	options, err := redis.ParseURL(redisURL)
	if err != nil {
		return nil, err
	}

	client := redis.NewClient(options)
	if err := client.Ping(ctx).Err(); err != nil {
		client.Close()
		return nil, err
	}

	return client, nil
}

// Positions live in one hash per group so a joining member can read them all at once.
func (repo *positionRepository) Set(ctx context.Context, groupID, userID string, position Position) error {
	payload, err := json.Marshal(position)
	if err != nil {
		return err
	}
	key := positionsKey(groupID)
	pipe := repo.client.TxPipeline()
	pipe.HSet(ctx, key, userID, payload)
	pipe.Expire(ctx, key, positionsTTL)
	_, err = pipe.Exec(ctx)
	return err
}

func (repo *positionRepository) Get(ctx context.Context, groupID, userID string) (*Position, error) {
	payload, err := repo.client.HGet(ctx, positionsKey(groupID), userID).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	var position Position
	if err := json.Unmarshal(payload, &position); err != nil {
		return nil, err
	}
	return &position, nil
}

func (repo *positionRepository) List(ctx context.Context, groupID string) (map[string]Position, error) {
	fields, err := repo.client.HGetAll(ctx, positionsKey(groupID)).Result()
	if err != nil {
		return nil, err
	}

	positions := make(map[string]Position, len(fields))
	for userID, payload := range fields {
		var position Position
		if err := json.Unmarshal([]byte(payload), &position); err != nil {
			continue
		}
		positions[userID] = position
	}
	return positions, nil
}

func positionsKey(groupID string) string {
	return fmt.Sprintf("group:%s:positions", groupID)
}
