package logger

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"runtime"
	"sort"
	"strings"

	"github.com/go-sql-driver/mysql"
)

// Logs keep the shape of a request (route, field names, sizes, error numbers) and never its
// content: bodies, query values, SQL parameters and driver messages can all carry credentials,
// contact details or message text.

const maxSummaryKeys = 30

var (
	safeKey     = regexp.MustCompile(`^[A-Za-z_][A-Za-z_.\-]{0,39}[0-9]{0,3}$`)
	safeSegment = regexp.MustCompile(`^([A-Za-z_:*][A-Za-z_.:*\-]{0,39}[0-9]{0,3}|[0-9]{1,7})$`)
	safeCode    = regexp.MustCompile(`^(-?[0-9]{1,4}|[A-Z][A-Z0-9_]{0,63})$`)
	sqlLiteral  = regexp.MustCompile(`(?s)'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"`)
	// Driver messages that were flattened into plain text before reaching the logger.
	driverText = regexp.MustCompile(`(?s)Error \d{4}(?: \([0-9A-Z]{5}\))?: .*`)
	driverHead = regexp.MustCompile(`^Error (\d{4})`)
)

// Summary is a content-free description of a body or query. Only this package can build a non-empty
// one, so the logger can tell a summary from raw content.
type Summary struct{ text string }

func (s Summary) String() string { return s.text }

// MarshalJSON writes the summary as a plain string.
func (s Summary) MarshalJSON() ([]byte, error) { return json.Marshal(s.text) }

// SummarizeBody describes a body by size and top-level field names. An error "code" is kept when
// it looks like one of our error codes and withCode is set (responses only).
func SummarizeBody(body []byte, withCode bool) Summary {
	if len(body) == 0 {
		return Summary{"0 bytes"}
	}
	var parsed interface{}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return Summary{fmt.Sprintf("%d bytes, non-JSON", len(body))}
	}
	switch val := parsed.(type) {
	case map[string]interface{}:
		keys := make([]string, 0, len(val))
		for k := range val {
			keys = append(keys, k)
		}
		out := fmt.Sprintf("%d bytes, fields=%s", len(body), summarizeKeys(keys))
		if withCode {
			if code := fmt.Sprint(val["code"]); safeCode.MatchString(code) {
				out += ", code=" + code
			}
		}
		return Summary{out}
	case []interface{}:
		return Summary{fmt.Sprintf("%d bytes, array of %d", len(body), len(val))}
	default:
		return Summary{fmt.Sprintf("%d bytes, scalar", len(body))}
	}
}

// SummarizeQuery lists the parameter names of a raw query string without their values.
func SummarizeQuery(rawQuery string) Summary {
	if rawQuery == "" {
		return Summary{}
	}
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		return Summary{"[unparsable query]"}
	}
	return SummarizeKeys(values)
}

// SummarizeKeys lists query parameter names without their values.
func SummarizeKeys(values url.Values) Summary {
	keys := make([]string, 0, len(values))
	for k := range values {
		keys = append(keys, k)
	}
	return Summary{summarizeKeys(keys)}
}

func summarizeKeys(keys []string) string {
	sort.Strings(keys)
	names := make([]string, 0, len(keys))
	hidden := 0
	for _, k := range keys {
		// Names can be data too, for example a map keyed by phone number.
		if len(names) >= maxSummaryKeys || !safeKey.MatchString(k) {
			hidden++
			continue
		}
		names = append(names, k)
	}
	if hidden > 0 {
		names = append(names, fmt.Sprintf("+%d other", hidden))
	}
	return "[" + strings.Join(names, " ") + "]"
}

// SafePath drops the query of a path and masks segments that look like data (phone numbers, chat
// IDs, addresses, tokens). Route words and short numeric IDs stay readable.
func SafePath(path string) string {
	if i := strings.IndexAny(path, "?#"); i >= 0 {
		path = path[:i]
	}
	segments := strings.Split(path, "/")
	for i, s := range segments {
		if s != "" && !safeSegment.MatchString(s) {
			segments[i] = "[id]"
		}
	}
	return strings.Join(segments, "/")
}

// SafeSQL masks literals written directly into a statement. Bound parameters are already left as
// placeholders by GormLogger.ParamsFilter.
func SafeSQL(sql string) string {
	return sqlLiteral.ReplaceAllString(sql, "?")
}

// SafeErrorText describes an error without the values a database driver quotes in its messages
// ("Duplicate entry 'a@b.c' for key ...").
func SafeErrorText(err error) string {
	if err == nil {
		return ""
	}
	text := err.Error()
	var dbErr *mysql.MySQLError
	if errors.As(err, &dbErr) {
		text = strings.ReplaceAll(text, dbErr.Error(), fmt.Sprintf("mysql error %d", dbErr.Number))
	}
	return safeText(text)
}

func safeText(text string) string {
	return driverText.ReplaceAllStringFunc(text, func(m string) string {
		return "mysql error " + driverHead.FindStringSubmatch(m)[1]
	})
}

// PanicSummary describes a recovered panic. Runtime errors (nil map, index out of range) are
// safe to print. Any other value may hold request data, so only its type is reported.
func PanicSummary(recovered interface{}) string {
	if err, ok := recovered.(runtime.Error); ok {
		return err.Error()
	}
	return fmt.Sprintf("%T", recovered)
}

// sanitizeFields returns a copy of fields that is safe to write to every sink. It covers callers
// that pass raw request data as well as the logging middleware.
func sanitizeFields(fields map[string]interface{}) map[string]interface{} {
	if fields == nil {
		return nil
	}
	out := make(map[string]interface{}, len(fields))
	for k, v := range fields {
		switch strings.ToLower(k) {
		case "body", "requestbody", "responsebody":
			switch body := v.(type) {
			case Summary:
				out[k] = body
			case string:
				out[k] = SummarizeBody([]byte(body), false)
			case []byte:
				out[k] = SummarizeBody(body, false)
			default:
				out[k] = "[body omitted]"
			}
		case "query":
			switch query := v.(type) {
			case Summary:
				out[k] = query
			case string:
				out[k] = SummarizeQuery(query)
			default:
				out[k] = "[query omitted]"
			}
		case "path":
			if raw, ok := v.(string); ok {
				out[k] = SafePath(raw)
			} else {
				out[k] = "[path omitted]"
			}
		default:
			switch val := v.(type) {
			case string:
				out[k] = safeText(val)
			case error:
				if k == "error" {
					out[k] = val // converted by log, which also records its type
				} else {
					out[k] = SafeErrorText(val)
				}
			default:
				out[k] = v
			}
		}
	}
	return out
}
