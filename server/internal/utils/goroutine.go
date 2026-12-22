package utils

import (
	"context"
	"fmt"
	"log"
	"runtime/debug"
	"strings"
	"sync"
)

// panicReport describes a recovered panic by its Go type and stack only. The
// value can hold customer data or keys, so it is never repeated. The runtime's
// own "panic" stack line is cut for the same reason; the frames below it stay.
func panicReport(recovered any) string {
	lines := strings.Split(string(debug.Stack()), "\n")
	for i, line := range lines {
		if trimmed := strings.TrimLeft(line, "\t"); strings.HasPrefix(trimmed, "panic(") || strings.HasPrefix(trimmed, "panic:") {
			lines[i] = "panic(...)"
		}
	}
	return fmt.Sprintf("type %T\nStack: %s", recovered, strings.Join(lines, "\n"))
}

// Go launches a goroutine with panic protection.
// Usage:
//
//	utils.Go(func() {
//	    // Your code here
//	})
func Go(f func()) {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[Goroutine] Panic recovered: %s", panicReport(r))
			}
		}()

		f()
	}()
}

// GoWithError launches a goroutine with panic protection and error handling.
// Errors are sent to the provided channel.
// Usage:
//
//	errChan := make(chan error, 1)
//	utils.GoWithError(errChan, func() error {
//	    return doSomething()
//	})
//	err := <-errChan
func GoWithError(errChan chan<- error, f func() error) {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[Goroutine] Panic recovered in GoWithError: %s", panicReport(r))
				if errChan != nil {
					errChan <- fmt.Errorf("panic: %T", r)
				}
			}
		}()

		if err := f(); err != nil && errChan != nil {
			errChan <- err
		}
	}()
}

// GoNamed launches a goroutine with panic protection and a name for better logging.
// Usage:
//
//	utils.GoNamed("pending-messages-sender", func() {
//	    // Your code here
//	})
func GoNamed(name string, f func()) {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[Goroutine:%s] Panic recovered: %s", name, panicReport(r))
			}
		}()

		f()
	}()
}

// GoNamedWithContext launches a goroutine with panic protection, name, and context.
// Usage:
//
//	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
//	defer cancel()
//	utils.GoNamedWithContext(ctx, "background-task", func(ctx context.Context) {
//	    for {
//	        select {
//	        case <-ctx.Done():
//	            return
//	        default:
//	            // Do work
//	        }
//	    }
//	})
func GoNamedWithContext(ctx context.Context, name string, f func(context.Context)) {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[Goroutine:%s] Panic recovered: %s", name, panicReport(r))
			}
		}()

		f(ctx)
	}()
}

// GoGroup manages a group of goroutines with panic protection.
// Usage:
//
//	group := utils.NewGoGroup("worker-group")
//	group.Go(func() {
//	    // Worker 1
//	})
//	group.Go(func() {
//	    // Worker 2
//	})
//	group.Wait() // Wait for all goroutines to complete
type GoGroup struct {
	name   string
	wg     sync.WaitGroup
	panic  bool
	panicMu sync.Mutex
}

// NewGoGroup creates a new named goroutine group.
func NewGoGroup(name string) *GoGroup {
	return &GoGroup{name: name}
}

// Go launches a goroutine in the group with panic protection.
func (g *GoGroup) Go(f func()) {
	g.wg.Add(1)

	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[Goroutine:%s] Panic recovered: %s", g.name, panicReport(r))

				g.panicMu.Lock()
				g.panic = true
				g.panicMu.Unlock()
			}
			g.wg.Done()
		}()

		f()
	}()
}

// Wait waits for all goroutines in the group to complete.
// Returns true if any goroutine panicked.
func (g *GoGroup) Wait() bool {
	g.wg.Wait()
	return g.panic
}

// GoPool manages a pool of worker goroutines with panic protection.
// Usage:
//
//	pool := utils.NewGoPool("worker-pool", 10) // 10 workers
//	pool.Submit(func() {
//	    // Task
//	})
//	pool.Shutdown() // Wait for all tasks to complete
type GoPool struct {
	name     string
	workers  int
	taskChan chan func()
	wg       sync.WaitGroup
	once     sync.Once
}

// NewGoPool creates a new goroutine pool.
func NewGoPool(name string, workers int) *GoPool {
	pool := &GoPool{
		name:     name,
		workers:  workers,
		taskChan: make(chan func(), workers*2),
	}

	// Start workers
	for i := 0; i < workers; i++ {
		pool.wg.Add(1)
		go pool.worker(i)
	}

	return pool
}

// Submit adds a task to the pool.
// Returns false if the pool has been shut down.
func (p *GoPool) Submit(f func()) bool {
	select {
	case p.taskChan <- f:
		return true
	default:
		log.Printf("[GoPool:%s] Task channel full, rejecting task", p.name)
		return false
	}
}

// worker processes tasks from the task channel.
func (p *GoPool) worker(id int) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[GoPool:%s] Worker %d panic recovered: %s", p.name, id, panicReport(r))
		}
		p.wg.Done()
	}()

	for task := range p.taskChan {
		task()
	}
}

// Shutdown gracefully shuts down the pool.
func (p *GoPool) Shutdown() {
	p.once.Do(func() {
		close(p.taskChan)
		p.wg.Wait()
		log.Printf("[GoPool:%s] Pool shut down", p.name)
	})
}

// GoBatch launches multiple goroutines with panic protection and waits for all to complete.
// Usage:
//
//	utils.GoBatch("batch-process", 10, func(i int) {
//	    processItem(i)
//	})
func GoBatch(name string, count int, f func(int)) {
	var wg sync.WaitGroup

	for i := 0; i < count; i++ {
		wg.Add(1)
		go func(index int) {
			defer func() {
				if r := recover(); r != nil {
					log.Printf("[Goroutine:%s:%d] Panic recovered: %s", name, index, panicReport(r))
				}
				wg.Done()
			}()

			f(index)
		}(i)
	}

	wg.Wait()
}
