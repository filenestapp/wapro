package middleware

import (
	"encoding/json"
	"net/url"
	"strings"
)

const redactedValue = "[REDACTED]"

// sensitiveBodyKeys are JSON keys whose values must never reach logs (compared case-insensitively).
var sensitiveBodyKeys = map[string]struct{}{
	"password":      {},
	"newpassword":   {},
	"oldpassword":   {},
	"code":          {},
	"emailcode":     {},
	"codeverifier":  {},
	"idtoken":       {},
	"token":         {},
	"refreshtoken":  {},
	"admintoken":    {},
	"extensionjwt":  {},
	"accesstoken":   {},
	"secret":        {},
	"clientsecret":  {},
	"apikey":        {},
	"authorization": {},
}

// IsCredentialPath reports whether a request path carries credentials in its body (sign-in,
// registration, codes, password changes, Google tokens). Such bodies are never logged: key-based
// redaction cannot cover every spelling the JSON decoder accepts.
func IsCredentialPath(path string) bool {
	p := strings.ToLower(path)
	return strings.Contains(p, "/auth/") ||
		strings.HasSuffix(p, "/login") ||
		strings.HasSuffix(p, "/register") ||
		strings.Contains(p, "password")
}

// RedactRequestBody returns a log-safe copy of a JSON body with sensitive values replaced.
// Bodies that are not JSON are not logged at all, since they cannot be redacted reliably.
func RedactRequestBody(body []byte) string {
	return redactBody(body, false)
}

// RedactResponseBody is RedactRequestBody for responses, where "code" is an error code and is kept.
func RedactResponseBody(body []byte) string {
	return redactBody(body, true)
}

func redactBody(body []byte, keepCode bool) string {
	var parsed interface{}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return "[non-JSON body omitted]"
	}
	redacted, err := json.Marshal(redactValue(parsed, keepCode))
	if err != nil {
		return "[body omitted]"
	}
	return string(redacted)
}

func redactValue(v interface{}, keepCode bool) interface{} {
	switch val := v.(type) {
	case map[string]interface{}:
		for k, inner := range val {
			lower := strings.ToLower(k)
			if _, ok := sensitiveBodyKeys[lower]; ok && !(keepCode && lower == "code") {
				// Redact whatever the value is: a code or token can arrive as a number.
				val[k] = redactedValue
				continue
			}
			val[k] = redactValue(inner, keepCode)
		}
		return val
	case []interface{}:
		for i, inner := range val {
			val[i] = redactValue(inner, keepCode)
		}
		return val
	default:
		return v
	}
}

// RedactQueryValues encodes query values for logging with sensitive keys masked.
func RedactQueryValues(values url.Values) string {
	out := make(url.Values, len(values))
	for key, v := range values {
		if _, ok := sensitiveBodyKeys[strings.ToLower(key)]; ok {
			out[key] = []string{redactedValue}
			continue
		}
		out[key] = v
	}
	return out.Encode()
}
