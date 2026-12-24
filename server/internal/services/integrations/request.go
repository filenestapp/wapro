package integrations

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"golang.org/x/net/http/httpguts"
)

// Request describes what an action sends.
type Request struct {
	Method  string            `json:"method"`
	Path    string            `json:"path"`
	Query   map[string]string `json:"query"`
	Headers map[string]string `json:"headers"`
	Body    any               `json:"body"`
}

const userAgent = "WA-Pro-Integrations/1.0"

const (
	maxRequestJSON = 64 << 10
	maxFields      = 50
	maxDepth       = 20
)

// transportHeaders are set by the HTTP client or change how it sends a request. With an idempotency
// key it sends a write again by itself when a connection breaks.
var transportHeaders = map[string]bool{
	"Host": true, "Content-Length": true, "Transfer-Encoding": true, "Connection": true, "Proxy-Connection": true,
	"Keep-Alive": true, "Upgrade": true, "Te": true, "Trailer": true, "Expect": true, "Accept-Encoding": true,
	"Idempotency-Key": true, "X-Idempotency-Key": true,
}

// signInHeaders hold what belongs into the connection's sign-in data.
var signInHeaders = map[string]bool{
	"Authorization": true, "Proxy-Authorization": true, "Cookie": true, "X-Api-Key": true, "Api-Key": true,
	"Apikey": true, "X-Auth-Token": true, "X-Access-Token": true,
}

func validHeader(name, value string) bool {
	return len(name) <= 100 && httpguts.ValidHeaderFieldName(name) && len(value) <= 1000 && httpguts.ValidHeaderFieldValue(value)
}

// check validates a request and returns the placeholders it uses, sorted.
func (r *Request) check(kind string) ([]string, error) {
	r.Method = strings.ToUpper(strings.TrimSpace(r.Method))
	switch r.Method {
	case http.MethodGet:
		if kind != KindRead {
			return nil, invalid("a GET action is always of kind read")
		}
		if r.Body != nil {
			return nil, invalid("a GET action has no body")
		}
	case http.MethodPost:
	case http.MethodPut, http.MethodPatch, http.MethodDelete:
		if kind != KindWrite {
			return nil, invalid("a %s action is always of kind write", r.Method)
		}
	default:
		return nil, invalid("unsupported method")
	}
	if len(r.Query) > maxFields || len(r.Headers) > maxFields {
		return nil, invalid("too many query parameters or headers")
	}

	names, err := checkPath(r.Path)
	if err != nil {
		return nil, err
	}
	for name, value := range r.Query {
		if name == "" || len(name) > 100 || strings.Contains(name, "{{") {
			return nil, invalid("invalid query parameter name")
		}
		used, err := placeholders(value, inQuery)
		if err != nil {
			return nil, err
		}
		names = append(names, used...)
	}
	for name, value := range r.Headers {
		if !validHeader(name, value) || strings.Contains(value, "{{") {
			return nil, invalid("invalid header")
		}
		if key := http.CanonicalHeaderKey(name); transportHeaders[key] || signInHeaders[key] {
			return nil, invalid("the header %s cannot be set here", key)
		}
	}
	used, err := checkBody(r.Body, 0)
	if err != nil {
		return nil, err
	}
	names = append(names, used...)
	slices.Sort(names)
	return slices.Compact(names), nil
}

func checkPath(path string) ([]string, error) {
	if path == "" {
		return nil, nil
	}
	if len(path) > 1000 || !strings.HasPrefix(path, "/") || strings.ContainsAny(path, "?#\\") {
		return nil, invalid("path must start with / and have no query or fragment")
	}
	// Any value stands in here as plain text, so only the fixed parts are checked.
	fixed := placeholder.ReplaceAllString(path, "x")
	if _, err := url.Parse("https://host" + fixed); err != nil || leavesPath(fixed) {
		return nil, invalid("invalid path")
	}
	return placeholders(path, inPath)
}

// escaped finds each escaped byte by itself, so that a plain % elsewhere does not end the check.
var escaped = regexp.MustCompile(`%[0-9A-Fa-f]{2}`)

// leavesPath reports whether a path has a part that means "this" or "the one above", also in
// escaped form or with something after it that some servers cut off, as in "..;x".
func leavesPath(path string) bool {
	for range 5 {
		for _, part := range strings.FieldsFunc(path, func(r rune) bool { return r == '/' || r == '\\' }) {
			part, _, _ = strings.Cut(part, ";")
			part = strings.TrimFunc(part, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) })
			if part == "." || part == ".." {
				return true
			}
		}
		decoded := escaped.ReplaceAllStringFunc(path, func(code string) string {
			char, _ := hex.DecodeString(code[1:])
			return string(char)
		})
		if decoded == path {
			break
		}
		path = decoded
	}
	return false
}

func checkBody(body any, depth int) ([]string, error) {
	if depth > maxDepth {
		return nil, invalid("the body is nested too deeply")
	}
	var names []string
	add := func(value any) error {
		used, err := checkBody(value, depth+1)
		names = append(names, used...)
		return err
	}
	switch value := body.(type) {
	case string:
		return placeholders(value, inBody)
	case []any:
		for _, item := range value {
			if err := add(item); err != nil {
				return nil, err
			}
		}
	case map[string]any:
		for key, item := range value {
			if strings.Contains(key, "{{") {
				return nil, invalid("placeholders are not allowed in body field names")
			}
			if err := add(item); err != nil {
				return nil, err
			}
		}
	}
	return names, nil
}

func fillBody(body any, values map[string]any) any {
	switch value := body.(type) {
	case string:
		if match := placeholder.FindStringSubmatch(value); match != nil && match[0] == value {
			return values[match[1]] // nil, so null, when it is missing
		}
		filled, _ := fill(value, values, nil)
		return filled
	case []any:
		filled := make([]any, len(value))
		for i, item := range value {
			filled[i] = fillBody(item, values)
		}
		return filled
	case map[string]any:
		filled := make(map[string]any, len(value))
		for key, item := range value {
			filled[key] = fillBody(item, values)
		}
		return filled
	default:
		return body
	}
}

// outgoing is a request with its values filled in, before the sign-in data is added.
type outgoing struct {
	method string
	url    *url.URL
	query  url.Values
	header http.Header
	body   []byte
}

func (r *Request) build(baseURL string, values map[string]any) (*outgoing, error) {
	path, missing := fill(r.Path, values, url.PathEscape)
	if missing != "" {
		return nil, invalid("input.%s is required", missing)
	}
	if leavesPath(path) {
		return nil, invalid("a value cannot be used in the path")
	}
	target, err := url.Parse(baseURL + path)
	if err != nil {
		return nil, invalid("invalid path")
	}
	out := &outgoing{method: r.Method, url: target, query: url.Values{}, header: http.Header{}}
	for name, template := range r.Query {
		if value, missing := fill(template, values, nil); missing == "" {
			out.query.Set(name, value)
		}
	}
	out.header.Set("User-Agent", userAgent)
	if r.Body != nil {
		var body bytes.Buffer
		encoder := json.NewEncoder(&body)
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(fillBody(r.Body, values)); err != nil {
			return nil, err
		}
		out.body = bytes.TrimRight(body.Bytes(), "\n")
		out.header.Set("Content-Type", "application/json")
	}
	for name, value := range r.Headers {
		out.header.Set(name, value)
	}
	return out, nil
}
