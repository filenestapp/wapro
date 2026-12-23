package integrations

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"
)

func testKey(fill string) string {
	return base64.StdEncoding.EncodeToString([]byte(strings.Repeat(fill, 32)))
}

func mustKeyring(t *testing.T, setting string) *Keyring {
	t.Helper()
	ring, err := ParseKeyring(setting)
	if err != nil {
		t.Fatal(err)
	}
	return ring
}

func TestKeyring(t *testing.T) {
	old := mustKeyring(t, "a:"+testKey("1"))
	stored, err := old.encrypt(1, "con_1", "value")
	if err != nil {
		t.Fatal(err)
	}
	if again, _ := old.encrypt(1, "con_1", "value"); again == stored || strings.Contains(stored, "value") {
		t.Fatalf("stored as %s, then %s", stored, again)
	}
	rotated := mustKeyring(t, "b:"+testKey("2")+", a:"+testKey("1"))
	for _, ring := range []*Keyring{old, rotated} {
		if value, err := ring.decrypt(1, "con_1", stored); err != nil || value != "value" {
			t.Fatalf("got %q, %v", value, err)
		}
	}
	if next, _ := rotated.encrypt(1, "con_1", "value"); !strings.HasPrefix(next, "b:") {
		t.Fatal("the first key does not encrypt")
	}
	for name, read := range map[string]func() (string, error){
		"other workspace":  func() (string, error) { return old.decrypt(2, "con_1", stored) },
		"other connection": func() (string, error) { return old.decrypt(1, "con_2", stored) },
		"missing key":      func() (string, error) { return mustKeyring(t, "b:"+testKey("2")).decrypt(1, "con_1", stored) },
		"wrong key":        func() (string, error) { return mustKeyring(t, "a:"+testKey("2")).decrypt(1, "con_1", stored) },
		"cut":              func() (string, error) { return old.decrypt(1, "con_1", "a:AAAA") },
		"empty":            func() (string, error) { return old.decrypt(1, "con_1", "") },
	} {
		if value, err := read(); !errors.Is(err, errUnreadable) || value != "" {
			t.Errorf("%s: got %q, %v", name, value, err)
		}
	}
}

func TestParseKeyringRefusesBadSettings(t *testing.T) {
	if ring, err := ParseKeyring("  "); ring != nil || err != nil {
		t.Fatalf("empty: %v, %v", ring, err)
	}
	for _, setting := range []string{testKey("1"), "a:short", "a:" + testKey("1") + ",", "a:" + testKey("1") + ",a:" + testKey("2"), "a b:" + testKey("1")} {
		ring, err := ParseKeyring(setting)
		if ring != nil || err == nil {
			t.Errorf("accepted %q", setting)
		} else if strings.Contains(err.Error(), testKey("1")) || strings.Contains(err.Error(), "short") {
			t.Errorf("the error repeats the setting: %v", err)
		}
	}
}

func parse(t *testing.T, text string) any {
	t.Helper()
	var value any
	if err := decodeJSON([]byte(text), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func TestRequestCheck(t *testing.T) {
	ok := Request{Method: "post", Path: "/v1/{{contact.id}}/x", Query: map[string]string{"q": "tag:{{contact.tags}}"},
		Headers: map[string]string{"Accept": "text/plain"}, Body: parse(t, `{"a":["{{ chat.messages }}",{"b":"{{contact.id}} and {{user.name}}"}]}`)}
	names, err := ok.check(KindWrite)
	if want := []string{"chat.messages", "contact.id", "contact.tags", "user.name"}; err != nil || !reflect.DeepEqual(names, want) {
		t.Fatalf("got %v, %v", names, err)
	}

	for name, test := range map[string]struct {
		request Request
		kind    string
	}{
		"method":               {Request{Method: "TRACE"}, KindRead},
		"writing get":          {Request{Method: "GET"}, KindWrite},
		"get with body":        {Request{Method: "GET", Body: "x"}, KindRead},
		"reading delete":       {Request{Method: "DELETE"}, KindRead},
		"relative path":        {Request{Method: "GET", Path: "orders"}, KindRead},
		"query in path":        {Request{Method: "GET", Path: "/a?b=c"}, KindRead},
		"parent":               {Request{Method: "GET", Path: "/a/../b"}, KindRead},
		"escaped parent":       {Request{Method: "GET", Path: "/a/%2e%2e/b"}, KindRead},
		"twice escaped":        {Request{Method: "GET", Path: "/a/%252e%252e/b"}, KindRead},
		"escaped slash":        {Request{Method: "GET", Path: "/a%2f..%2fb"}, KindRead},
		"bad escape":           {Request{Method: "GET", Path: "/a%zz"}, KindRead},
		"list in path":         {Request{Method: "GET", Path: "/{{contact.tags}}"}, KindRead},
		"messages in query":    {Request{Method: "GET", Query: map[string]string{"a": "{{chat.messages}}"}}, KindRead},
		"messages in a text":   {Request{Method: "POST", Body: "all: {{chat.messages}}"}, KindRead},
		"unknown name":         {Request{Method: "POST", Body: "{{contact.secret}}"}, KindRead},
		"expression":           {Request{Method: "POST", Body: "{{contact.name | upper}}"}, KindRead},
		"open braces":          {Request{Method: "POST", Body: "{{contact.name"}, KindRead},
		"name in field name":   {Request{Method: "POST", Body: map[string]any{"{{contact.name}}": 1}}, KindRead},
		"sign-in header":       {Request{Method: "GET", Headers: map[string]string{"authorization": "x"}}, KindRead},
		"host header":          {Request{Method: "GET", Headers: map[string]string{"Host": "x"}}, KindRead},
		"idempotency header":   {Request{Method: "POST", Headers: map[string]string{"idempotency-key": "x"}}, KindWrite},
		"idempotency header 2": {Request{Method: "POST", Headers: map[string]string{"X-Idempotency-Key": "x"}}, KindWrite},
		"parent with suffix":   {Request{Method: "GET", Path: "/a/..;x/b"}, KindRead},
		"percent and parent":   {Request{Method: "GET", Path: "/100%25/%252e%252e/b"}, KindRead},
		"escaped suffix":       {Request{Method: "GET", Path: "/a/%2e.%3bx/b"}, KindRead},
		"header line break":    {Request{Method: "GET", Headers: map[string]string{"A": "x\r\nB: y"}}, KindRead},
		"header placeholder":   {Request{Method: "GET", Headers: map[string]string{"A": "{{contact.name}}"}}, KindRead},
		"invalid header name":  {Request{Method: "GET", Headers: map[string]string{"A B": "x"}}, KindRead},
	} {
		var refused *InputError
		if _, err := test.request.check(test.kind); !errors.As(err, &refused) {
			t.Errorf("%s: got %v", name, err)
		}
	}
	deep := any("x")
	for range maxDepth + 1 {
		deep = []any{deep}
	}
	if _, err := (&Request{Method: "POST", Body: deep}).check(KindRead); err == nil {
		t.Error("accepted a deep body")
	}
}

func TestBuildFillsAndEscapes(t *testing.T) {
	request := Request{Method: "POST", Path: "/c/{{contact.name}}", Query: map[string]string{
		"phone": "+{{contact.phone}}", "mail": "{{contact.email}}", "tags": "{{contact.tags}}", "none": "{{user.name}}", "fixed": "a b"},
		Headers: map[string]string{"Content-Type": "application/vnd.api+json"},
		Body: parse(t, `{"big":12345678901234567890,"at":"{{message.at}}","mine":"{{message.fromMe}}","tags":"{{contact.tags}}",
			"none":"{{contact.email}}","mixed":"<{{contact.name}}|{{contact.email}}>","history":"{{chat.messages}}","keep":[true,null]}`)}
	names, err := request.check(KindWrite)
	if err != nil {
		t.Fatal(err)
	}
	sent := parse(t, `{"contact":{"name":"A/b c?#\"}","phone":"65&x=1","email":"","tags":["x","y"],"extra":1},"user":null,
		"message":{"at":1797900000000,"fromMe":false},"chat":{"messages":[{"fromMe":true,"at":5,"text":"hi","id":"left out"}]},"other":{}}`)
	values, err := readInput(sent.(map[string]any), names)
	if err != nil {
		t.Fatal(err)
	}
	out, err := request.build("https://api.example.com/v1", values)
	if err != nil {
		t.Fatal(err)
	}
	if got := out.url.String(); got != "https://api.example.com/v1/c/A%2Fb%20c%3F%23%22%7D" {
		t.Errorf("url %s", got)
	}
	if got := out.query.Encode(); got != "fixed=a+b&phone=%2B65%26x%3D1&tags=x%2Cy" {
		t.Errorf("query %s", got)
	}
	want := `{"at":1797900000000,"big":12345678901234567890,"history":[{"fromMe":true,"at":5,"text":"hi"}],"keep":[true,null],` +
		`"mine":false,"mixed":"<A/b c?#\"}|>","none":null,"tags":["x","y"]}`
	if string(out.body) != want {
		t.Errorf("body\n%s\n%s", out.body, want)
	}
	if out.header.Get("Content-Type") != "application/vnd.api+json" {
		t.Error("the content type was not kept")
	}

	for _, name := range []string{"", "..", ".", "../../admin", `..\admin`, "%2e%2e", "100%/%2e%2e/b", "%zz/%2e%2e", "%2e%2e/100%", "..;x", "a/..;x/b", "..%3Bx", ".;", "..\t", ".. "} {
		if _, err := request.build("https://api.example.com/v1", map[string]any{"contact.name": name}); name != "" && err == nil {
			t.Errorf("accepted %q in the path", name)
		}
	}
	for _, name := range []string{"100%", "50% off", "a..b", "...", "%41"} {
		if _, err := request.build("https://api.example.com/v1", map[string]any{"contact.name": name}); err != nil {
			t.Errorf("refused %q in the path: %v", name, err)
		}
	}
	if _, err := request.build("https://api.example.com/v1", nil); err == nil {
		t.Error("accepted a path without its value")
	}
}

func TestReadInputRefusesWrongTypes(t *testing.T) {
	for name, text := range map[string]string{
		"contact.name": `{"contact":{"name":5}}`, "contact.tags": `{"contact":{"tags":["a",1]}}`, "contact.isGroup": `{"contact":{"isGroup":"yes"}}`,
		"message.at": `{"message":{"at":"now"}}`, "chat.messages": `{"chat":{"messages":[{"text":"a"}]}}`, "contact.id": `{"contact":"x"}`,
	} {
		if _, err := readInput(parse(t, text).(map[string]any), []string{name}); err == nil {
			t.Errorf("accepted %s", text)
		}
	}
	if values, err := readInput(nil, []string{"contact.name"}); err != nil || len(values) != 0 {
		t.Errorf("no input: %v, %v", values, err)
	}
}

func TestReadOutput(t *testing.T) {
	answer := []byte(`{"items":[{"number":12345678901234567890,"a.b":{"c d":true}}],"error":null}`)
	fields, err := readOutput(answer, "", map[string]string{"n": "$.items[0].number", "deep": "$.items[0]['a.b']['c d']",
		"past": "$.items[7].number", "odd": "$.items.number", "no": "$.error.text", "all": "$"})
	if err != nil {
		t.Fatal(err)
	}
	got := fields.(map[string]any)
	if got["n"] != json.Number("12345678901234567890") || got["deep"] != true || got["past"] != nil || got["odd"] != nil || got["no"] != nil || got["all"] == nil {
		t.Errorf("got %v", got)
	}
	for _, test := range []struct {
		answer, contentType string
		output              map[string]string
		want                any
		fails               bool
	}{
		{"", "", nil, nil, false},
		{"", "", map[string]string{"a": "$.a"}, map[string]any{"a": nil}, false},
		{"plain \xff", "text/plain", nil, "plain \uFFFD", false},
		{"<html>", "application/json", nil, nil, true},
		{"<html>", "text/html", map[string]string{"a": "$.a"}, nil, true},
		{"{} {}", "application/json", nil, nil, true},
	} {
		got, err := readOutput([]byte(test.answer), test.contentType, test.output)
		if (err != nil) != test.fails || !reflect.DeepEqual(got, test.want) {
			t.Errorf("%q: got %v, %v", test.answer, got, err)
		}
	}
	for _, path := range []string{"", "a", "$a", "$.", "$..a", "$[x]", "$[-1]", "$.a[", "$['a'", "$.a b"} {
		if checkOutput(map[string]string{"a": path}) == nil {
			t.Errorf("accepted %q", path)
		}
	}
	if checkOutput(map[string]string{"a-b": "$"}) == nil {
		t.Error("accepted a field name")
	}
}

func TestLimiter(t *testing.T) {
	l, now := newLimiter(), time.Now()
	// take starts a run that ends at once, so only the runs per minute count.
	take := func(at time.Time, user, connection string) time.Duration {
		wait, done := l.take(at, "workspace:1", user, connection)
		if (wait == 0) != (done != nil) {
			t.Fatal("a refused run can be ended, or a started one cannot")
		}
		if done != nil {
			done()
		}
		return wait
	}
	for i := range runsPerUser {
		if take(now, "user:1", "connection:a") != 0 {
			t.Fatalf("stopped at %d", i)
		}
	}
	if wait := take(now.Add(20*time.Second), "user:1", "connection:a"); wait != 40*time.Second {
		t.Fatalf("wait %v", wait)
	}
	for i := range runsPerConnection - runsPerUser {
		if take(now, "user:2", "connection:a") != 0 {
			t.Fatalf("second user stopped at %d", i)
		}
	}
	if take(now, "user:3", "connection:a") == 0 {
		t.Fatal("the connection has no limit")
	}
	if take(now, "user:3", "connection:b") != 0 {
		t.Fatal("a refused run was counted")
	}
	if take(now.Add(limitWindow), "user:1", "connection:a") != 0 {
		t.Fatal("the window does not end")
	}
}

func TestLimiterOfRunsAtTheSameTime(t *testing.T) {
	l, now := newLimiter(), time.Now()
	var ends []func()
	for i := range runningInAll {
		wait, done := l.take(now, fmt.Sprintf("workspace:%d", i/runningPerWorkspace), fmt.Sprintf("user:%d", i/runningPerUser), "connection:a")
		if wait != 0 {
			t.Fatalf("stopped at %d", i)
		}
		ends = append(ends, done)
		if i == runningPerUser-1 {
			if wait, _ := l.take(now, "workspace:0", "user:0", "connection:b"); wait != runningWait {
				t.Fatalf("one user can start more: %v", wait)
			}
		}
		if i == runningPerWorkspace-1 {
			if wait, _ := l.take(now, "workspace:0", "user:new", "connection:b"); wait != runningWait {
				t.Fatalf("one workspace can start more: %v", wait)
			}
		}
	}
	if wait, _ := l.take(now, "workspace:new", "user:new", "connection:b"); wait != runningWait {
		t.Fatalf("the server can start more: %v", wait)
	}
	ends[0]()
	ends[0]() // counts once
	if wait, done := l.take(now, "workspace:new", "user:new", "connection:b"); wait != 0 {
		t.Fatalf("a run that ended still counts: %v", wait)
	} else {
		done()
	}
	for _, end := range ends[1:] {
		end()
	}
	if l.inAll != 0 || len(l.running) != 0 {
		t.Fatalf("left %d, %v", l.inAll, l.running)
	}
}

func TestActionLimits(t *testing.T) {
	action := func(name string, timeout int) ActionInput {
		return ActionInput{Name: name, Kind: KindRead, Request: Request{Method: "GET"}, TimeoutSeconds: timeout}
	}
	for _, good := range []ActionInput{action("a", 0), action(strings.Repeat("é", 80), minTimeout), action(" a ", MaxTimeout)} {
		if _, err := good.check(); err != nil {
			t.Errorf("%q, %d s: %v", good.Name, good.TimeoutSeconds, err)
		}
	}
	for _, bad := range []ActionInput{action("", 30), action("  ", 30), action("a\nb", 30), action(strings.Repeat("a", 81), 30),
		action("a", minTimeout-1), action("a", MaxTimeout+1), action("a", -1)} {
		if _, err := bad.check(); err == nil {
			t.Errorf("accepted %q, %d s", bad.Name, bad.TimeoutSeconds)
		}
	}
	if _, err := checkAuth(Auth{Type: AuthAPIKey, In: InHeader, Name: "idempotency-key"}); err == nil {
		t.Error("accepted a transport header as the name of a key")
	}
}

func TestCheckBaseURL(t *testing.T) {
	for raw, want := range map[string]string{" https://api.example.com/v1/ ": "https://api.example.com/v1", "https://api.example.com:8443": "https://api.example.com:8443"} {
		if got, err := checkBaseURL(raw); err != nil || got != want {
			t.Errorf("%q: %q, %v", raw, got, err)
		}
	}
	path := strings.Repeat("a", maxBaseURL-len("https://api.example.com/"))
	if _, err := checkBaseURL("https://api.example.com/" + path); err != nil {
		t.Errorf("longest address: %v", err)
	}
	for _, raw := range []string{"https://api.example.com/a" + path, "https://api.example.com/" + strings.Repeat("é", 100), "https://api.example.com/..;x/b",
		"", "http://api.example.com", "https://", "https://user:pw@api.example.com", "https://api.example.com?a=b",
		"https://api.example.com#x", "https://localhost", "https://127.0.0.1", "https://[::1]", "https://169.254.169.254/latest",
		"https://api.example.com/../x", "https://api.example.com/{{contact.id}}", "https:api.example.com"} {
		if got, err := checkBaseURL(raw); err == nil {
			t.Errorf("accepted %q as %q", raw, got)
		}
	}
}
