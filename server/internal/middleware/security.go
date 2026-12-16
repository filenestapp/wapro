package middleware

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
)

var defaultProductionOrigins = []string{
	"https://web.whatsapp.com",
	"https://admin-portal.wapro.ai",
	"https://wapro.ai",
	"https://www.wapro.ai",
	"https://chat.wapro.ai",
	"chrome-extension://*",
}

// MaxBodySize caps the request body size for incoming HTTP requests.
func MaxBodySize(limit int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		if limit > 0 && c.Request != nil && c.Request.Body != nil {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		}
		c.Next()
	}
}

type rateLimitBucket struct {
	count   int
	resetAt time.Time
}

type rateLimiter struct {
	mu      sync.Mutex
	buckets map[string]*rateLimitBucket
	lastGC  time.Time
}

var globalRateLimiter = &rateLimiter{
	buckets: make(map[string]*rateLimitBucket),
	lastGC:  time.Now(),
}

// RateLimit enforces a per-IP sliding/fixed window limit for sensitive endpoints.
func RateLimit(name string, maxRequests int, window time.Duration) gin.HandlerFunc {
	return func(c *gin.Context) {
		if maxRequests <= 0 || window <= 0 {
			c.Next()
			return
		}

		now := time.Now()
		key := name + ":" + c.ClientIP()

		globalRateLimiter.mu.Lock()
		if now.Sub(globalRateLimiter.lastGC) >= 5*time.Minute && len(globalRateLimiter.buckets) > 1024 {
			for k, b := range globalRateLimiter.buckets {
				if now.After(b.resetAt) {
					delete(globalRateLimiter.buckets, k)
				}
			}
			globalRateLimiter.lastGC = now
		}

		bucket, exists := globalRateLimiter.buckets[key]
		if !exists || now.After(bucket.resetAt) {
			globalRateLimiter.buckets[key] = &rateLimitBucket{
				count:   1,
				resetAt: now.Add(window),
			}
			globalRateLimiter.mu.Unlock()
			c.Next()
			return
		}

		if bucket.count >= maxRequests {
			globalRateLimiter.mu.Unlock()
			response.Error(c, http.StatusTooManyRequests, http.StatusTooManyRequests, "Too many requests")
			c.Abort()
			return
		}

		bucket.count++
		globalRateLimiter.mu.Unlock()
		c.Next()
	}
}

// IsOriginAllowed checks whether an HTTP or WebSocket Origin header is permitted.
// In production, a bare "*" configuration never opens credentials to arbitrary sites;
// it falls back to WAPro's known production origins plus explicit allowlist entries.
func IsOriginAllowed(origin string, allowed []string, env string) bool {
	trimmedOrigin := strings.TrimSpace(origin)
	if trimmedOrigin == "" {
		return true
	}

	isProd := strings.EqualFold(strings.TrimSpace(env), "production")
	effectiveAllowed := allowed
	if len(effectiveAllowed) == 0 {
		if isProd {
			effectiveAllowed = defaultProductionOrigins
		} else {
			return true
		}
	}

	onlyWildcard := len(effectiveAllowed) == 1 && strings.TrimSpace(effectiveAllowed[0]) == "*"
	if onlyWildcard {
		if !isProd {
			return true
		}
		effectiveAllowed = defaultProductionOrigins
	}

	for _, candidate := range effectiveAllowed {
		pattern := strings.TrimSpace(candidate)
		if pattern == "" {
			continue
		}
		if pattern == "*" {
			if !isProd {
				return true
			}
			continue
		}
		if strings.HasSuffix(pattern, "*") {
			prefix := strings.TrimSuffix(pattern, "*")
			if strings.HasPrefix(trimmedOrigin, prefix) {
				return true
			}
			continue
		}
		if strings.EqualFold(trimmedOrigin, pattern) {
			return true
		}
	}

	return false
}
