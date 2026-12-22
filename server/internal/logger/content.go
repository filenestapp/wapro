package logger

import (
	"fmt"
	"sync/atomic"
)

// contentLogging is off unless LOG_SENSITIVE_CONTENT=true.
var contentLogging atomic.Bool

// SetContentLogging decides whether diagnostic prints may show customer content: messages, chat and
// contact IDs, file names, and error text that can quote them. Such prints go to the console only,
// never to the log files or the log table. Never pass credentials to the functions below: sign-in
// names, passwords, codes and tokens stay out of logs whatever the setting.
func SetContentLogging(enabled bool) { contentLogging.Store(enabled) }

// Content returns value for a diagnostic print, or a placeholder when content logging is off.
func Content(value interface{}) interface{} {
	if contentLogging.Load() {
		return value
	}
	return "[hidden]"
}

// ErrorDetail returns the full error text, or its safe class when content logging is off.
func ErrorDetail(err error) string {
	if err != nil && contentLogging.Load() {
		return err.Error()
	}
	return SafeErrorText(err)
}

// PrintContent prints a line that is of use only with its content. It does nothing when content
// logging is off.
func PrintContent(format string, args ...interface{}) {
	if contentLogging.Load() {
		fmt.Printf("[content] "+format+"\n", args...)
	}
}
