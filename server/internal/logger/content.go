package logger

import (
	"encoding/json"
	"fmt"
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

// ContentLogging reports whether content logging is on, for callers whose content is costly to prepare.
func ContentLogging() bool { return contentLogging.Load() }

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

// OnlyFields prepares a JSON body for PrintContent. It keeps the listed fields and leaves out everything else, including text that a remote service composed. The
// same list applies inside listed objects and arrays.
//
// A field listed as true may hold a plain value. A field listed as false only contains others: when
// a service puts text there instead, the text is hidden.
func OnlyFields(body []byte, fields map[string]bool) string {
	var value interface{}
	if err := json.Unmarshal(body, &value); err != nil {
		return SummarizeBody(body, false).String()
	}
	kept, err := json.Marshal(keepFields(value, fields))
	if err != nil {
		return SummarizeBody(body, false).String()
	}
	return string(kept)
}

func keepFields(value interface{}, fields map[string]bool) interface{} {
	switch v := value.(type) {
	case map[string]interface{}:
		out := map[string]interface{}{}
		for name, item := range v {
			isValue, listed := fields[name]
			if !listed {
				continue
			}
			switch item.(type) {
			case map[string]interface{}, []interface{}:
				item = keepFields(item, fields)
			default:
				if !isValue && item != nil {
					item = "[hidden]"
				}
			}
			out[name] = item
		}
		return out
	case []interface{}:
		out := make([]interface{}, 0, len(v))
		for _, item := range v {
			out = append(out, keepFields(item, fields))
		}
		return out
	}
	return "[hidden]" // a bare value has no name that could be listed
}
