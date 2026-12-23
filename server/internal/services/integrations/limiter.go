package integrations

import (
	"strings"
	"sync"
	"time"
)

const (
	limitWindow       = time.Minute
	runsPerUser       = 60
	runsPerConnection = 120
)

type window struct {
	count int
	ends  time.Time
}

// limiter counts runs in windows of a minute, for this server process only.
type limiter struct {
	mu      sync.Mutex
	windows map[string]*window
	cleanAt time.Time
}

func newLimiter() *limiter { return &limiter{windows: map[string]*window{}} }

// take counts one run for the user and the connection, or returns how long to wait and counts nothing.
func (l *limiter) take(now time.Time, user, connection string) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.After(l.cleanAt) {
		for key, w := range l.windows {
			if !now.Before(w.ends) {
				delete(l.windows, key)
			}
		}
		l.cleanAt = now.Add(limitWindow)
	}
	var wait time.Duration
	keys := []string{user, connection}
	for _, key := range keys {
		w := l.windows[key]
		if w == nil || !now.Before(w.ends) {
			l.windows[key] = &window{ends: now.Add(limitWindow)}
			continue
		}
		most := runsPerConnection
		if strings.HasPrefix(key, "user:") {
			most = runsPerUser
		}
		if w.count >= most {
			wait = max(wait, w.ends.Sub(now))
		}
	}
	if wait > 0 {
		return wait
	}
	for _, key := range keys {
		l.windows[key].count++
	}
	return 0
}
