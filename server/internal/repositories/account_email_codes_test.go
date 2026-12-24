package repositories

import (
	"errors"
	"testing"
	"time"
)

func TestAccountDeliveryWindows(t *testing.T) {
	start := time.Date(2026, 12, 19, 2, 0, 0, 0, time.UTC)
	var history []int64
	attempt := func(offset time.Duration, retryAt time.Duration) {
		t.Helper()
		next, retry, err := reserveDelivery(history, start.Add(offset), mailboxRules(time.Minute))
		if retryAt == 0 {
			if err != nil {
				t.Fatalf("at %v: %v", offset, err)
			}
			history = next
			if len(history) > 10 {
				t.Fatal("window grew without bound")
			}
			return
		}
		if !errors.Is(err, ErrCodeCooldown) || !retry.Equal(start.Add(retryAt)) {
			t.Fatalf("at %v: retry %v, err %v", offset, retry, err)
		}
	}
	attempt(0, 0)
	attempt(-time.Minute, time.Minute) // A backward wall-clock step extends the wait.
	attempt(59*time.Second, time.Minute)
	for i := 1; i < 5; i++ {
		attempt(time.Duration(i)*time.Minute, 0)
	}
	attempt(5*time.Minute, time.Hour)
	for i := 0; i < 5; i++ {
		attempt(time.Hour+time.Duration(i)*time.Minute, 0)
	}
	attempt(65*time.Minute, 24*time.Hour)
	attempt(24*time.Hour-time.Millisecond, 24*time.Hour)
	attempt(24*time.Hour, 0)
	if _, _, err := reserveDelivery([]int64{2, 1}, start, mailboxRules(time.Minute)); err == nil {
		t.Fatal("unsorted history accepted")
	}
}
