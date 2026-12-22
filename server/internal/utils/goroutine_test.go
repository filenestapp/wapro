package utils_test

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/utils"
)

// TestBasicGo tests basic panic protection
func TestBasicGo(t *testing.T) {
	panicked := false
	utils.Go(func() {
		panicked = true
	})

	time.Sleep(50 * time.Millisecond)
	if !panicked {
		t.Error("Go did not execute")
	}
}

// TestGoPanic tests panic recovery
func TestGoPanic(t *testing.T) {
	// This should not crash the test
	utils.Go(func() {
		panic("test panic")
	})

	time.Sleep(50 * time.Millisecond)
	// If we reach here, panic was recovered
}

// TestGoNamed tests named goroutine
func TestGoNamed(t *testing.T) {
	executed := false
	utils.GoNamed("test-goroutine", func() {
		executed = true
	})

	time.Sleep(50 * time.Millisecond)
	if !executed {
		t.Error("GoNamed did not execute")
	}
}

// TestGoWithError tests error handling
func TestGoWithError(t *testing.T) {
	errChan := make(chan error, 1)

	utils.GoWithError(errChan, func() error {
		return errors.New("test error")
	})

	err := <-errChan
	if err == nil {
		t.Error("Expected error")
	}
	if err.Error() != "test error" {
		t.Errorf("Wrong error: %v", err)
	}
}

// TestGoWithErrorPanic tests panic in GoWithError
func TestGoWithErrorPanic(t *testing.T) {
	errChan := make(chan error, 1)

	utils.GoWithError(errChan, func() error {
		panic("test panic")
	})

	err := <-errChan
	if err == nil {
		t.Error("Expected error from panic")
	}
	// The panic value is not repeated; only its Go type is reported.
	if err.Error() != "panic: string" {
		t.Errorf("Wrong error message: %v", err)
	}
}

// TestGoNamedWithContext tests context cancellation
func TestGoNamedWithContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	executed := false

	utils.GoNamedWithContext(ctx, "test-context", func(ctx context.Context) {
		<-ctx.Done()
		executed = true
	})

	cancel()
	time.Sleep(50 * time.Millisecond)

	if !executed {
		t.Error("Goroutine did not handle cancellation")
	}
}

// TestGoNamedWithContextTimeout tests timeout
func TestGoNamedWithContextTimeout(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()

	executed := false
	stopped := false

	utils.GoNamedWithContext(ctx, "test-timeout", func(ctx context.Context) {
		for {
			select {
			case <-ctx.Done():
				stopped = true
				return
			default:
				time.Sleep(1 * time.Millisecond)
				executed = true
			}
		}
	})

	time.Sleep(50 * time.Millisecond)

	if !executed {
		t.Error("Goroutine did not execute")
	}
	if !stopped {
		t.Error("Goroutine did not stop on timeout")
	}
}

// TestGoGroup tests group wait
func TestGoGroup(t *testing.T) {
	group := utils.NewGoGroup("test-group")
	var count atomic.Int32

	for i := 0; i < 5; i++ {
		group.Go(func() {
			count.Add(1)
		})
	}

	panicked := group.Wait()

	if got := count.Load(); got != 5 {
		t.Errorf("Expected 5, got %d", got)
	}
	if panicked {
		t.Error("Group should not have panicked")
	}
}

// TestGoGroupWithPanic tests group with panic
func TestGoGroupWithPanic(t *testing.T) {
	group := utils.NewGoGroup("test-panic-group")

	for i := 0; i < 5; i++ {
		idx := i
		group.Go(func() {
			if idx == 2 {
				panic("test panic")
			}
		})
	}

	panicked := group.Wait()

	if !panicked {
		t.Error("Group should have panicked")
	}
}

// TestGoPool tests worker pool
func TestGoPool(t *testing.T) {
	pool := utils.NewGoPool("test-pool", 3)
	count := 0
	var mu sync.Mutex

	// Submit is non-blocking and rejects tasks when the queue is full,
	// so only accepted tasks are expected to run.
	accepted := 0
	for i := 0; i < 10; i++ {
		if pool.Submit(func() {
			time.Sleep(10 * time.Millisecond)
			mu.Lock()
			count++
			mu.Unlock()
		}) {
			accepted++
		}
	}

	pool.Shutdown()

	mu.Lock()
	defer mu.Unlock()
	if accepted == 0 {
		t.Fatal("Expected the pool to accept at least one task")
	}
	if count != accepted {
		t.Errorf("Expected %d accepted tasks to run, got %d", accepted, count)
	}
}

// TestGoBatch tests batch execution
func TestGoBatch(t *testing.T) {
	count := 0
	var mu sync.Mutex

	utils.GoBatch("test-batch", 10, func(i int) {
		mu.Lock()
		count++
		mu.Unlock()
	})

	mu.Lock()
	if count != 10 {
		mu.Unlock()
		t.Errorf("Expected 10, got %d", count)
		return
	}
	mu.Unlock()
}

// TestGoBatchWithPanic tests batch with panic
func TestGoBatchWithPanic(t *testing.T) {
	count := 0
	var mu sync.Mutex

	utils.GoBatch("test-batch-panic", 10, func(i int) {
		mu.Lock()
		count++
		mu.Unlock()

		if i == 5 {
			panic("test panic")
		}
	})

	mu.Lock()
	if count != 10 {
		mu.Unlock()
		t.Errorf("Expected all 10 to execute despite panic, got %d", count)
		return
	}
	mu.Unlock()
}

// BenchmarkGo benchmarks basic Go
func BenchmarkGo(b *testing.B) {
	for i := 0; i < b.N; i++ {
		utils.Go(func() {
			time.Sleep(1 * time.Nanosecond)
		})
	}
}

// BenchmarkGoNamed benchmarks named Go
func BenchmarkGoNamed(b *testing.B) {
	for i := 0; i < b.N; i++ {
		utils.GoNamed("bench", func() {
			time.Sleep(1 * time.Nanosecond)
		})
	}
}

// Example_usage demonstrates usage examples
func Example_usage() {
	// 1. Basic usage
	utils.Go(func() {
		fmt.Println("Task completed")
	})

	// 2. Named goroutine
	utils.GoNamed("send-email", func() {
		fmt.Println("Email sent")
	})

	// 3. With error handling
	errChan := make(chan error, 1)
	utils.GoWithError(errChan, func() error {
		return errors.New("example error")
	})
	err := <-errChan
	fmt.Printf("Error: %v\n", err)

	// 4. With context
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	utils.GoNamedWithContext(ctx, "long-task", func(ctx context.Context) {
		select {
		case <-ctx.Done():
			fmt.Println("Task cancelled")
			return
		default:
			fmt.Println("Task completed")
		}
	})

	// 5. Group
	group := utils.NewGoGroup("example-group")
	group.Go(func() {
		fmt.Println("Task 1")
	})
	group.Go(func() {
		fmt.Println("Task 2")
	})
	group.Wait()

	// 6. Pool
	pool := utils.NewGoPool("example-pool", 5)
	pool.Submit(func() {
		fmt.Println("Pool task")
	})
	pool.Shutdown()

	// 7. Batch
	utils.GoBatch("example-batch", 3, func(i int) {
		fmt.Printf("Batch item %d\n", i)
	})
}
