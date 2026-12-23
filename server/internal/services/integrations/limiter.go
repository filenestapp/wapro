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

	// Runs at the same time. An answer is held in memory, so these also limit how much is used.
	runningPerUser      = 5
	runningPerWorkspace = 15 // so that one workspace cannot take all
	runningInAll        = 50
	runningWait         = 5 * time.Second // when to try again, as nobody knows when a run ends
)

type window struct {
	count int
	ends  time.Time
}

// limiter counts runs in windows of a minute and those that have not ended, for this server process only.
type limiter struct {
	mu      sync.Mutex
	windows map[string]*window
	cleanAt time.Time
	running map[string]int // by user and by workspace
	inAll   int
}

func newLimiter() *limiter { return &limiter{windows: map[string]*window{}, running: map[string]int{}} }

// take counts one run for the workspace, the user and the connection, or returns how long to wait and counts
// nothing. A counted run must call done when it ends.
func (l *limiter) take(now time.Time, workspace, user, connection string) (wait time.Duration, done func()) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.inAll >= runningInAll || l.running[workspace] >= runningPerWorkspace || l.running[user] >= runningPerUser {
		return runningWait, nil
	}
	if now.After(l.cleanAt) {
		for key, w := range l.windows {
			if !now.Before(w.ends) {
				delete(l.windows, key)
			}
		}
		l.cleanAt = now.Add(limitWindow)
	}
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
		return wait, nil
	}
	for _, key := range keys {
		l.windows[key].count++
	}
	l.inAll++
	l.running[workspace]++
	l.running[user]++
	ended := false
	return 0, func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		if ended {
			return
		}
		ended = true
		l.inAll--
		for _, key := range []string{workspace, user} {
			if l.running[key]--; l.running[key] == 0 {
				delete(l.running, key)
			}
		}
	}
}
