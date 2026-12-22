package logger

import (
	"fmt"
	"sync/atomic"
)

// contentLogging is off unless LOG_SENSITIVE_CONTENT=true.
var contentLogging atomic.Bool

// SetContentLogging decides whether diagnostic prints may show customer content: messages, chat and
// contact IDs, and file names. They go to the process output only, never to the log
// files or the log table. Never pass credentials to the functions below: sign-in names, passwords,
// codes and tokens stay out of logs whatever the setting. That includes raw errors and panics,
// because remote services repeat credentials in them.
func SetContentLogging(enabled bool) { contentLogging.Store(enabled) }

// Content returns value for a diagnostic print, or a placeholder when content logging is off.
func Content(value interface{}) interface{} {
	if contentLogging.Load() {
		return value
	}
	return "[hidden]"
}

// PrintContent prints a line that is of use only with its content. It does nothing when content
// logging is off.
func PrintContent(format string, args ...interface{}) {
	if contentLogging.Load() {
		fmt.Printf("[content] "+format+"\n", args...)
	}
}
