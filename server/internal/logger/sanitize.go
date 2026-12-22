package logger

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/go-sql-driver/mysql"
	"gorm.io/gorm"
)

// Logs describe a request (route, sizes, counts, error classes) and never carry its content.
// Everything here is an allowlist: a value is written only when its field is known to hold
// diagnostics and the value looks like one. Anything else is reduced to its type and size.

var (
	safeFieldName = regexp.MustCompile(`^[A-Za-z][A-Za-z_]{0,39}$`)
	safeWord      = regexp.MustCompile(`^([A-Za-z][A-Za-z0-9_.:/\-]{0,63}|[0-9]{1,6})$`)
	shortNumber   = regexp.MustCompile(`^[0-9]{1,6}$`)
	longDigits    = regexp.MustCompile(`[0-9]{6,}`)
	safeTraceID   = regexp.MustCompile(`^[0-9A-Za-z\-]{1,64}$`)
	safeCode      = regexp.MustCompile(`^(-?[0-9]{1,4}|[A-Z][A-Z0-9_]{0,63})$`)
	// Quoted literals (also unterminated ones), then hexadecimal and decimal numbers.
	sqlLiteral = regexp.MustCompile(`(?s)'(?:[^'\\]|\\.|'')*(?:'|\\?$)|"(?:[^"\\]|\\.|"")*(?:"|\\?$)|\b0x[0-9A-Fa-f]+\b|\b[0-9]+(?:\.[0-9]+)?\b`)
	quotedText = regexp.MustCompile(`(?s)'[^']*'|"[^"]*"`)
	orderBy    = regexp.MustCompile(`(?i)\border\s+by\b`)
	// Error numbers and HTTP statuses inside messages that were flattened to text.
	driverNumber = regexp.MustCompile(`\bError ([0-9]{4})\b`)
	httpStatus   = regexp.MustCompile(`(?i)\bstatus(?: code)?[ :=]+([1-5][0-9]{2})\b`)
)

// diagnosticFields may keep a number, a bool or a time.
var diagnosticFields = map[string]bool{
	"tenantid": true, "userid": true, "adminuserid": true, "taskid": true,
	"status": true, "statuscode": true, "httpstatus": true,
	"latency": true, "elapsed": true, "rows": true, "version": true, "targetindex": true,
	"count": true, "totalcount": true, "page": true, "perpage": true, "per_page": true,
	"length": true, "attempts": true, "maxattempts": true, "maxtokens": true,
	"nextretryat": true, "failedat": true, "requestbytes": true, "responsebytes": true,
}

// wordFields hold short words that the server chooses itself. Do not add a field that can repeat
// request input, such as a prompt or business type name.
var wordFields = map[string]bool{
	"component": true, "handler": true, "operation": true, "environment": true, "version": true,
	"model": true, "field": true, "sourcefield": true, "errortype": true,
}

// Summary is a content-free description. Only this package can build a non-empty one, so the
// logger can tell a summary from raw content.
type Summary struct{ text string }

func (s Summary) String() string { return s.text }

// MarshalJSON writes the summary as a plain string.
func (s Summary) MarshalJSON() ([]byte, error) { return json.Marshal(s.text) }

// SummarizeBody describes a body by size and number of top-level entries. Names are left out
// because clients choose them. An error "code" is kept when withCode is set (responses only) and
// it looks like one of our error codes.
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
		out := fmt.Sprintf("%d bytes, %d fields", len(body), len(val))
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

// SummarizeQuery reports how many parameters a raw query has.
func SummarizeQuery(rawQuery string) Summary {
	if rawQuery == "" {
		return Summary{}
	}
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		return Summary{"unparsable query"}
	}
	return Summary{fmt.Sprintf("%d parameters", len(values))}
}

const (
	unmatchedPath = "[unmatched path]"
	maxPathLength = 2048
)

// routeTemplates holds the registered routes, split into segments.
var routeTemplates atomic.Pointer[[][]string]

// SetRouteTemplates tells the logger which routes exist, see SafePath.
func SetRouteTemplates(templates []string) {
	split := make([][]string, 0, len(templates))
	for _, t := range templates {
		split = append(split, strings.Split(t, "/"))
	}
	routeTemplates.Store(&split)
}

// SafePath names a path by the registered route it belongs to, so no segment that a client chose
// is logged. A path without a route gets a fixed name.
func SafePath(path string) string {
	if i := strings.IndexAny(path, "?#"); i >= 0 {
		path = path[:i]
	}
	templates := routeTemplates.Load()
	if templates == nil || len(path) > maxPathLength {
		return unmatchedPath
	}
	segments := strings.Split(path, "/")
	best, bestFixed := unmatchedPath, -1
	for _, template := range *templates {
		if fixed, ok := matchRoute(template, segments); ok && fixed > bestFixed {
			best, bestFixed = strings.Join(template, "/"), fixed
		}
	}
	return best
}

// matchRoute reports whether segments fit the template and how many of them are fixed words.
func matchRoute(template, segments []string) (fixed int, ok bool) {
	for i, t := range template {
		if strings.HasPrefix(t, "*") {
			return fixed, len(segments) > i
		}
		if i >= len(segments) {
			return 0, false
		}
		switch {
		case t == segments[i]:
			fixed++
		case !strings.HasPrefix(t, ":") || segments[i] == "":
			return 0, false
		}
	}
	return fixed, len(segments) == len(template)
}

// KnownMethod returns a standard HTTP method, or "OTHER" for one a client made up.
func KnownMethod(method string) string {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch,
		http.MethodDelete, http.MethodOptions, http.MethodConnect, http.MethodTrace:
		return method
	}
	return "OTHER"
}

// SafeSQL masks every literal in a statement and drops everything after ORDER BY: callers pass
// orderings as raw text, some of it from requests. Bound parameters are already left as
// placeholders, see GormLogger.ParamsFilter.
func SafeSQL(statement string) string {
	if loc := orderBy.FindStringIndex(statement); loc != nil {
		statement = statement[:loc[0]] + "ORDER BY ..."
	}
	return sqlLiteral.ReplaceAllString(statement, "?")
}

// knownErrors are fixed errors whose name says enough and holds no data.
var knownErrors = []struct {
	err  error
	name string
}{
	{context.Canceled, "context canceled"},
	{context.DeadlineExceeded, "deadline exceeded"},
	{gorm.ErrRecordNotFound, "record not found"},
	{sql.ErrNoRows, "no rows"},
	{sql.ErrTxDone, "transaction already finished"},
	{sql.ErrConnDone, "database connection closed"},
	{io.ErrUnexpectedEOF, "unexpected EOF"},
	{io.EOF, "EOF"},
}

// SafeErrorText classifies an error. Its message is never used as is: drivers, scanners and remote
// services quote the values they reject. The log entry's source and stack say where it happened.
func SafeErrorText(err error) string {
	if err == nil {
		return ""
	}
	var dbErr *mysql.MySQLError
	if errors.As(err, &dbErr) {
		return fmt.Sprintf("mysql error %d", dbErr.Number)
	}
	for _, known := range knownErrors {
		if errors.Is(err, known.err) {
			return known.name
		}
	}
	var (
		syntaxErr *json.SyntaxError
		typeErr   *json.UnmarshalTypeError
		numErr    *strconv.NumError
		netErr    net.Error
	)
	switch {
	case errors.As(err, &syntaxErr):
		return "invalid JSON"
	case errors.As(err, &typeErr):
		return "unexpected JSON type"
	case errors.As(err, &numErr):
		return "invalid number"
	case errors.As(err, &netErr):
		if netErr.Timeout() {
			return "network timeout"
		}
		return "network error"
	}
	return classifyErrorText(err.Error())
}

func classifyErrorText(text string) string {
	if m := driverNumber.FindStringSubmatch(text); m != nil {
		return "mysql error " + m[1]
	}
	if m := httpStatus.FindStringSubmatch(text); m != nil {
		return "remote status " + m[1]
	}
	return fmt.Sprintf("unclassified error (%d bytes)", len(text))
}

// safeMessage keeps the fixed part of a log message. Callers append details after ": ".
func safeMessage(msg string) string {
	if i := strings.Index(msg, ": "); i >= 0 {
		msg = msg[:i]
	}
	return longDigits.ReplaceAllString(quotedText.ReplaceAllString(msg, "?"), "?")
}

// PanicSummary describes a recovered panic. Runtime errors (nil map, index out of range) are
// safe to print. Any other value may hold request data, so only its type is reported.
func PanicSummary(recovered interface{}) Summary {
	if err, ok := recovered.(runtime.Error); ok {
		return Summary{err.Error()}
	}
	return Summary{fmt.Sprintf("%T", recovered)}
}

// sanitizeFields builds the map that every sink receives. The result holds only scalars and
// summaries, so callers may keep changing their own values while the database sink still runs.
func sanitizeFields(fields map[string]interface{}) map[string]interface{} {
	if fields == nil {
		return nil
	}
	out := make(map[string]interface{}, len(fields))
	hidden := 0
	for name, value := range fields {
		if !safeFieldName.MatchString(name) {
			hidden++
			continue
		}
		out[name] = safeFieldValue(name, value)
		if err, ok := value.(error); ok && name == "error" {
			out["errorType"] = fmt.Sprintf("%T", err)
		}
	}
	if hidden > 0 {
		out["hiddenFields"] = hidden
	}
	return out
}

func safeFieldValue(name string, value interface{}) interface{} {
	switch val := value.(type) {
	case nil:
		return nil
	case Summary:
		return val
	case error:
		return SafeErrorText(val)
	}
	key := strings.ToLower(name)
	rv := reflect.ValueOf(value)
	for rv.Kind() == reflect.Pointer && !rv.IsNil() {
		rv = rv.Elem()
	}
	text, isText := "", rv.Kind() == reflect.String
	if isText {
		text = rv.String()
	} else if raw, ok := value.([]byte); ok {
		text, isText = string(raw), true
	}
	if isText {
		switch key {
		case "body", "requestbody", "responsebody":
			return SummarizeBody([]byte(text), false)
		case "query":
			return SummarizeQuery(text)
		case "path":
			return SafePath(text)
		case "sql":
			return SafeSQL(text)
		case "error":
			return classifyErrorText(text)
		case "ip", "clientip":
			if net.ParseIP(text) != nil {
				return text
			}
		case "useragent":
			return safeUserAgent(text)
		case "userid":
			// Some callers hold numeric IDs as text.
			if shortNumber.MatchString(text) {
				return text
			}
		case "method":
			return KnownMethod(text)
		case "traceid":
			if safeTraceID.MatchString(text) {
				return text
			}
		}
		if text == "" || wordFields[key] && safeWord.MatchString(text) && !longDigits.MatchString(text) {
			return text
		}
		return Summary{fmt.Sprintf("[text, %d bytes]", len(text))}
	}
	if rv.Kind() == reflect.Bool {
		return rv.Bool()
	}
	if diagnosticFields[key] || strings.HasSuffix(name, "Ms") || strings.HasSuffix(name, "Length") {
		switch val := rv.Interface().(type) {
		case time.Time:
			return val
		case time.Duration:
			return val.String()
		}
		if rv.CanInt() || rv.CanUint() || rv.CanFloat() {
			return rv.Interface()
		}
	}
	switch rv.Kind() {
	case reflect.Map, reflect.Slice, reflect.Array:
		return Summary{fmt.Sprintf("[%s, %d entries]", rv.Kind(), rv.Len())}
	}
	return Summary{fmt.Sprintf("[%s]", rv.Kind())}
}

var (
	// Checked in order: Edge and Opera also name Chrome, and Chrome also names Safari.
	userAgentFamilies = []string{"Electron", "Edg", "OPR", "Chrome", "Firefox", "Safari", "okhttp", "curl", "PostmanRuntime", "Go-http-client", "python-requests", "axios", "node"}
	userAgentComment  = regexp.MustCompile(`\([^)]*\)`)
	userAgentVersion  = regexp.MustCompile(`^([0-9]{1,3})(?:[. ]|$)`)
)

// safeUserAgent keeps the client family and its major version. The header is free text.
func safeUserAgent(text string) string {
	products := strings.Fields(userAgentComment.ReplaceAllString(text, " "))
	for _, family := range userAgentFamilies {
		for _, product := range products {
			version, ok := strings.CutPrefix(product, family+"/")
			if !ok {
				continue
			}
			if m := userAgentVersion.FindStringSubmatch(version); m != nil {
				return family + " " + m[1]
			}
			return family
		}
	}
	return fmt.Sprintf("other (%d bytes)", len(text))
}
