package services

import (
	"context"

	"github.com/go-redis/redis/v8"
)

type redisDesktopUpdateIndexCache struct {
	client *redis.Client
}

// NewRedisDesktopUpdateIndexCache creates a Redis-backed release index cache.
func NewRedisDesktopUpdateIndexCache(
	client *redis.Client,
) DesktopUpdateIndexCache {
	if client == nil {
		return nil
	}
	return &redisDesktopUpdateIndexCache{client: client}
}

func (c *redisDesktopUpdateIndexCache) Get(
	ctx context.Context,
	key string,
) ([]byte, error) {
	return c.client.Get(ctx, key).Bytes()
}

func (c *redisDesktopUpdateIndexCache) Set(
	ctx context.Context,
	key string,
	value []byte,
) error {
	return c.client.Set(ctx, key, value, 0).Err()
}
