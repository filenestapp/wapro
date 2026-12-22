package logger

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sync/atomic"
)

// contentLogging is off unless LOG_SENSITIVE_CONTENT=true.
var contentLogging atomic.Bool

// SetContentLogging decides whether diagnostic prints may show customer content: messages, chat and
// contact IDs, file names and CRM records. They go to the process output only, never to the log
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

var credentialName = regexp.MustCompile(`(?i)token|secret|passw|pwd|auth|api.?key|credential|cookie|session|otp|pin$|verif`)

// WithoutCredentials prepares a JSON body for PrintContent: the value of every field that is named
// like a credential is masked. A body that is not JSON is only described, as nothing can be told
// apart in it.
func WithoutCredentials(body []byte) string {
	var value interface{}
	if err := json.Unmarshal(body, &value); err != nil {
		return SummarizeBody(body, false).String()
	}
	masked, err := json.Marshal(maskCredentials(value))
	if err != nil {
		return SummarizeBody(body, false).String()
	}
	return string(masked)
}

func maskCredentials(value interface{}) interface{} {
	switch v := value.(type) {
	case map[string]interface{}:
		for name, item := range v {
			if credentialName.MatchString(name) {
				v[name] = "[hidden]"
			} else {
				v[name] = maskCredentials(item)
			}
		}
	case []interface{}:
		for i, item := range v {
			v[i] = maskCredentials(item)
		}
	}
	return value
}
