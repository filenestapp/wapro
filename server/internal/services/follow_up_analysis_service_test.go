package services

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

var followUpNow = time.Date(2026, 3, 11, 7, 0, 0, 0, time.UTC) // Wednesday 15:00 in Singapore.

func followUpBody(chats string) string {
	return `{"timeZone":"Asia/Singapore","locale":"zh","chats":` + chats + `}`
}

func followUpMessageJSON(ref string, at time.Time, text string) string {
	quoted, _ := json.Marshal(text)
	return fmt.Sprintf(`{"ref":"%s","fromMe":false,"at":%d,"text":%s}`, ref, at.UnixMilli(), quoted)
}

func followUpChatJSON(ref string, messages ...string) string {
	return `{"ref":"` + ref + `","messages":[` + strings.Join(messages, ",") + `]}`
}

func TestParseFollowUpRequest(t *testing.T) {
	msg := func(ref string) string { return followUpMessageJSON(ref, followUpNow, "hello") }
	many := func(n int, item func(int) string) string {
		var out []string
		for i := range n {
			out = append(out, item(i))
		}
		return strings.Join(out, ",")
	}
	chats := func(n int) string {
		return "[" + many(n, func(i int) string { return followUpChatJSON(fmt.Sprint("c", i), msg("m1")) }) + "]"
	}
	messages := func(n int, text string) string {
		return "[" + followUpChatJSON("c1", many(n, func(i int) string { return followUpMessageJSON(fmt.Sprint("m", i), followUpNow, text) })) + "]"
	}
	one := "[" + followUpChatJSON("c1", msg("m1")) + "]"
	withMedia := func(content string) string {
		return followUpBody("[" + followUpChatJSON("c1", msg("m1"), fmt.Sprintf(`{"ref":"m2","fromMe":true,"at":%d%s}`, followUpNow.UnixMilli(), content)) + "]")
	}
	at := func(at time.Time) string {
		return followUpBody("[" + followUpChatJSON("c1", followUpMessageJSON("m1", at, "x")) + "]")
	}
	for _, tc := range []struct {
		name, body string
		valid      bool
	}{
		{"one chat", followUpBody(one), true},
		{"ten chats", followUpBody(chats(10)), true},
		{"eleven chats", followUpBody(chats(11)), false},
		{"no chats", followUpBody("[]"), false},
		{"null chat", followUpBody("[null]"), false},
		{"twenty messages", followUpBody(messages(20, "x")), true},
		{"twenty-one messages", followUpBody(messages(21, "x")), false},
		{"no messages", followUpBody("[" + followUpChatJSON("c1") + "]"), false},
		{"500 characters", followUpBody(messages(1, strings.Repeat("字", 500))), true},
		{"501 characters", followUpBody(messages(1, strings.Repeat("字", 501))), false},
		{"4000 per chat", followUpBody(messages(8, strings.Repeat("字", 500))), true},
		{"over 4000 per chat", followUpBody(messages(9, strings.Repeat("字", 445))), false},
		{"blank text", followUpBody(messages(1, " \n ")), false},
		{"nine days old", at(followUpNow.Add(-9 * 24 * time.Hour)), true},
		{"older than nine days", at(followUpNow.Add(-9*24*time.Hour - time.Second)), false},
		{"one hour ahead", at(followUpNow.Add(time.Hour)), true},
		{"more than one hour ahead", at(followUpNow.Add(time.Hour + time.Second)), false},
		{"newest first", followUpBody("[" + followUpChatJSON("c1", msg("m1"), followUpMessageJSON("m2", followUpNow.Add(-time.Hour), "x")) + "]"), false},
		{"same chat ref twice", followUpBody("[" + followUpChatJSON("c1", msg("m1")) + "," + followUpChatJSON("c1", msg("m1")) + "]"), false},
		{"same message ref twice", followUpBody("[" + followUpChatJSON("c1", msg("m1"), msg("m1")) + "]"), false},
		{"same message ref in two chats", followUpBody("[" + followUpChatJSON("c1", msg("m1")) + "," + followUpChatJSON("c2", msg("m1")) + "]"), true},
		{"phone number as ref", followUpBody("[" + followUpChatJSON("100@c.us", msg("m1")) + "]"), false},
		{"no locale", `{"timeZone":"Asia/Singapore","chats":` + one + `}`, true},
		{"null locale", `{"timeZone":"Asia/Singapore","locale":null,"chats":` + one + `}`, false},
		{"other locale", `{"timeZone":"Asia/Singapore","locale":"fr","chats":` + one + `}`, false},
		{"no zone", `{"chats":` + one + `}`, false},
		{"empty zone", `{"timeZone":"","chats":` + one + `}`, false},
		{"server zone", `{"timeZone":"Local","chats":` + one + `}`, false},
		{"unknown zone", `{"timeZone":"Mars/Base","chats":` + one + `}`, false},
		{"unknown field", `{"timeZone":"Asia/Singapore","name":"x","chats":` + one + `}`, false},
		{"unknown message field", strings.Replace(followUpBody(one), `"text"`, `"phone":"1","text"`, 1), false},
		{"no direction", strings.Replace(followUpBody(one), `"fromMe":false,`, "", 1), false},
		{"null direction", strings.Replace(followUpBody(one), `"fromMe":false`, `"fromMe":null`, 1), false},
		{"image", withMedia(`,"media":"image"`), true},
		{"audio", withMedia(`,"media":"audio"`), true},
		{"video", withMedia(`,"media":"video"`), true},
		{"document", withMedia(`,"media":"document"`), true},
		{"other media", withMedia(`,"media":"sticker"`), false},
		{"null media", withMedia(`,"media":null`), false},
		{"text and media", withMedia(`,"media":"image","text":"x"`), false},
		{"null text and media", withMedia(`,"media":"image","text":null`), false},
		{"text and null media", withMedia(`,"media":null,"text":"x"`), false},
		{"neither text nor media", withMedia(""), false},
		{"null text", withMedia(`,"text":null`), false},
		{"number as text", withMedia(`,"text":1`), false},
		{"only media", followUpBody("[" + followUpChatJSON("c1", fmt.Sprintf(`{"ref":"m1","fromMe":true,"at":%d,"media":"image"}`, followUpNow.UnixMilli())) + "]"), false},
		{"trailing value", followUpBody(one) + "{}", false},
		{"trailing bracket", followUpBody(one) + "]", false},
		{"not JSON", "hello", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req, err := ParseFollowUpRequest([]byte(tc.body), followUpNow)
			if (err == nil) != tc.valid {
				t.Fatalf("valid=%v, error %v", tc.valid, err)
			}
			if err != nil && err != ErrFollowUpRequest {
				t.Fatalf("the error can carry request text: %v", err)
			}
			if err == nil && !req.Now.Equal(followUpNow) {
				t.Fatalf("now %v", req.Now)
			}
			if tc.name == "image" && !reflect.DeepEqual(req.Chats[0].Messages[1], FollowUpMessage{Ref: "m2", FromMe: true, At: time.UnixMilli(followUpNow.UnixMilli()), Media: "image"}) {
				t.Fatalf("message %+v", req.Chats[0].Messages[1])
			}
			if tc.name == "no locale" && req.Locale != "en" {
				t.Fatalf("locale %q", req.Locale)
			}
		})
	}
}

func TestFollowUpDue(t *testing.T) {
	zone := func(name string) *time.Location {
		loc, err := time.LoadLocation(name)
		if err != nil {
			t.Fatal(err)
		}
		return loc
	}
	sgt, madrid := zone("Asia/Singapore"), zone("Europe/Madrid")
	text := func(s string) *string { return &s }
	for _, tc := range []struct {
		name       string
		day, clock *string
		sent       time.Time
		loc        *time.Location
		want       string
		dateOnly   bool
		invalid    bool
	}{
		{"day and time", text("2026-03-13"), text("15:30"), followUpNow, sgt, "2026-03-13T15:30:00+08:00", false, false},
		{"day only", text("2026-03-13"), nil, followUpNow, sgt, "2026-03-13T10:00:00+08:00", true, false},
		{"today after ten", text("2026-03-11"), nil, followUpNow, sgt, "2026-03-11T15:00:00+08:00", true, false},
		{"yesterday", text("2026-03-10"), nil, followUpNow, sgt, "", false, false},
		{"earlier today", text("2026-03-11"), text("14:00"), followUpNow, sgt, "", false, false},
		{"unclear", nil, nil, followUpNow, sgt, "", false, false},
		{"time without day", nil, text("15:00"), followUpNow, sgt, "", false, false},
		{"370 days", text("2027-03-15"), text("10:00"), followUpNow, sgt, "2027-03-15T10:00:00+08:00", false, false},
		{"too far", text("2027-03-17"), text("10:00"), followUpNow, sgt, "", false, false},
		{"skipped hour", text("2026-03-29"), text("02:30"), followUpNow, madrid, "", false, false},
		{"after the change", text("2026-03-29"), text("03:30"), followUpNow, madrid, "2026-03-29T03:30:00+02:00", false, false},
		{"repeated hour", text("2026-10-25"), text("02:30"), followUpNow, madrid, "", false, false},
		{"before the repeated hour", text("2026-10-25"), text("01:30"), followUpNow, madrid, "2026-10-25T01:30:00+02:00", false, false},
		{"no such day", text("2026-02-30"), nil, followUpNow, sgt, "", false, true},
		{"no such time", text("2026-03-13"), text("25:00"), followUpNow, sgt, "", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			due, dateOnly, ok := followUpDue(tc.day, tc.clock, tc.sent, tc.loc)
			got := ""
			if due != nil {
				got = time.UnixMilli(*due).In(tc.loc).Format(time.RFC3339)
			}
			if got != tc.want || dateOnly != tc.dateOnly || ok == tc.invalid {
				t.Fatalf("got %q dateOnly=%v ok=%v", got, dateOnly, ok)
			}
		})
	}
}

// fakeFollowUpAI answers each call with the next reply and records the chats it was asked about.
type fakeFollowUpAI struct {
	mu      sync.Mutex
	replies []followUpReply
	asked   [][]string
	bodies  []string
}

type followUpReply struct {
	content, finish string
	status          int
	delay           time.Duration
}

// calls returns the chats of each call so far. A timed-out call can still be on its way in the fake.
func (f *fakeFollowUpAI) calls() [][]string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([][]string(nil), f.asked...)
}

func (f *fakeFollowUpAI) service(t *testing.T) FollowUpAnalysisService {
	t.Helper()
	logger.Initialize(logger.Config{Level: "ERROR"})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		var input struct {
			Chats []struct {
				Ref string `json:"ref"`
			} `json:"chats"`
		}
		json.Unmarshal([]byte(body.Messages[1].Content), &input)
		var refs []string
		for _, c := range input.Chats {
			refs = append(refs, c.Ref)
		}
		f.mu.Lock()
		reply := followUpReply{status: http.StatusTeapot}
		if len(f.asked) < len(f.replies) {
			reply = f.replies[len(f.asked)]
		}
		f.asked = append(f.asked, refs)
		f.bodies = append(f.bodies, body.Messages[1].Content)
		f.mu.Unlock()
		select {
		case <-time.After(reply.delay):
		case <-r.Context().Done():
			return
		}
		if reply.status != 0 {
			w.WriteHeader(reply.status)
			return
		}
		if reply.finish == "" {
			reply.finish = "stop"
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{
			"message": map[string]any{"role": "assistant", "content": reply.content}, "finish_reason": reply.finish,
		}}})
	}))
	t.Cleanup(srv.Close)
	return NewFollowUpAnalysisService("fixture", srv.URL, "fixture")
}

func followUpChats(n int) FollowUpRequest {
	loc, _ := time.LoadLocation("Asia/Singapore")
	req := FollowUpRequest{Now: followUpNow.Add(26 * time.Hour), Location: loc, Locale: "en"}
	for i := range n {
		req.Chats = append(req.Chats, FollowUpChat{Ref: fmt.Sprint("c", i+1), Messages: []FollowUpMessage{
			{Ref: "m1", At: followUpNow, Text: fmt.Sprintf("order %d", i+1)},
			{Ref: "m2", At: followUpNow, FromMe: true, Text: "ok"},
			{Ref: "m3", At: followUpNow, Text: "thanks"},
		}})
	}
	return req
}

func followUpAnswer(entries ...string) string {
	return `{"chats":[` + strings.Join(entries, ",") + `]}`
}

func followUpEntry(ref string, suggestions ...string) string {
	return `{"ref":"` + ref + `","suggestions":[` + strings.Join(suggestions, ",") + `]}`
}

func followUpItem(kind, action, source string) string {
	return fmt.Sprintf(`{"kind":%q,"action":%q,"day":"2026-03-13","time":null,"sourceRef":%q}`, kind, action, source)
}

func TestFollowUpAnalysisChecksEachChat(t *testing.T) {
	good := followUpItem("request", "Send the price", "m1")
	due := time.Date(2026, 3, 13, 2, 0, 0, 0, time.UTC).UnixMilli()
	want := FollowUpSuggestion{Kind: "request", Action: "Send the price", DueAt: &due, DateOnly: true, SourceRef: "m1"}
	for _, tc := range []struct {
		name, content string
		status        string
		suggestions   []FollowUpSuggestion
	}{
		{"valid", followUpAnswer(followUpEntry("c1", good)), "ok", []FollowUpSuggestion{want}},
		{"fenced", "```json\n" + followUpAnswer(followUpEntry("c1", good)) + "\n```", "ok", []FollowUpSuggestion{want}},
		{"nothing found", followUpAnswer(followUpEntry("c1")), "ok", []FollowUpSuggestion{}},
		{"message of no chat", followUpAnswer(followUpEntry("c1", followUpItem("request", "Send", "m9"))), "", nil},
		{"one invalid of two", followUpAnswer(followUpEntry("c1", followUpItem("request", "Send", "m9"), good)), "ok", []FollowUpSuggestion{want}},
		{"same message twice", followUpAnswer(followUpEntry("c1", good, followUpItem("promise", "Again", "m1"))), "ok", []FollowUpSuggestion{want}},
		{"unknown kind", followUpAnswer(followUpEntry("c1", followUpItem("payment", "Send", "m1"))), "", nil},
		{"empty action", followUpAnswer(followUpEntry("c1", followUpItem("request", "  ", "m1"))), "", nil},
		{"long action", followUpAnswer(followUpEntry("c1", followUpItem("request", strings.Repeat("字", 81), "m1"))), "", nil},
		{"unknown field", followUpAnswer(`{"ref":"c1","note":"x","suggestions":[]}`), "", nil},
		{"no list", followUpAnswer(`{"ref":"c1"}`), "", nil},
		{"two entries for one chat", followUpAnswer(followUpEntry("c1", good), followUpEntry("c1")), "", nil},
		{"unrequested chat", followUpAnswer(followUpEntry("c7", good)), "", nil},
		{"prose", "There is nothing to do.", "", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ai := &fakeFollowUpAI{replies: []followUpReply{{content: tc.content}, {content: tc.content}}}
			got, err := ai.service(t).Analyze(context.Background(), followUpChats(1))
			if tc.status == "" {
				if err == nil || AIErrorMessage(err) != "AI analysis failed" || len(ai.calls()) != 2 {
					t.Fatalf("got %+v, error %v after %d calls", got, err, len(ai.calls()))
				}
				return
			}
			if err != nil || !reflect.DeepEqual(got, []FollowUpChatResult{{"c1", tc.status, tc.suggestions}}) || len(ai.calls()) != 1 {
				t.Fatalf("got %+v, error %v after %d calls", got, err, len(ai.calls()))
			}
		})
	}
}

func TestFollowUpAnalysisLimitsSuggestions(t *testing.T) {
	ai := &fakeFollowUpAI{replies: []followUpReply{{content: followUpAnswer(followUpEntry("c1",
		followUpItem("request", "One", "m1"), followUpItem("promise", "Two", "m2"), followUpItem("request", "Three", "m3")))}}}
	got, err := ai.service(t).Analyze(context.Background(), followUpChats(1))
	if err != nil || len(got[0].Suggestions) != 2 || got[0].Suggestions[1].Action != "Two" {
		t.Fatalf("got %+v, error %v", got, err)
	}
}

func TestFollowUpAnalysisCitesOnlyTexts(t *testing.T) {
	req := followUpChats(1)
	req.Chats[0].Messages[1] = FollowUpMessage{Ref: "m2", At: followUpNow, Media: "image"}
	ai := &fakeFollowUpAI{replies: []followUpReply{{content: followUpAnswer(followUpEntry("c1",
		followUpItem("request", "One", "m2"), followUpItem("request", "Two", "m1")))}}}
	got, err := ai.service(t).Analyze(context.Background(), req)
	if err != nil || len(got[0].Suggestions) != 1 || got[0].Suggestions[0].SourceRef != "m1" {
		t.Fatalf("got %+v, error %v", got, err)
	}
}

func TestFollowUpAnalysisRetriesOnce(t *testing.T) {
	defer func(d time.Duration) { followUpCallLimit = d }(followUpCallLimit)
	followUpCallLimit = 300 * time.Millisecond
	full := func(from, to int) string {
		var entries []string
		for i := from; i <= to; i++ {
			entries = append(entries, followUpEntry(fmt.Sprint("c", i)))
		}
		return followUpAnswer(entries...)
	}
	refs := func(from, to int) (out []string) {
		for i := from; i <= to; i++ {
			out = append(out, fmt.Sprint("c", i))
		}
		return
	}
	for _, tc := range []struct {
		name    string
		replies []followUpReply
		second  []string
		ok      []string
		message string
	}{
		{"all in one call", []followUpReply{{content: full(1, 10)}}, nil, refs(1, 10), ""},
		{"only the missing chats again", []followUpReply{{content: full(1, 7)}, {content: full(1, 10)}}, refs(8, 10), refs(1, 10), ""},
		{"still missing", []followUpReply{{content: full(1, 7)}, {content: full(8, 8)}}, refs(8, 10), refs(1, 8), ""},
		{"cut off", []followUpReply{{content: full(1, 10), finish: "length"}, {content: full(1, 5)}}, refs(1, 5), refs(1, 5), ""},
		{"refused", []followUpReply{{finish: "content_filter"}, {content: full(1, 5)}}, refs(1, 5), refs(1, 5), ""},
		{"timed out", []followUpReply{{delay: 5 * time.Second}, {content: full(1, 5)}}, refs(1, 5), refs(1, 5), ""},
		{"timed out twice", []followUpReply{{delay: 5 * time.Second}, {delay: 5 * time.Second}}, refs(1, 5), nil, "AI request timed out"},
		{"provider failure", []followUpReply{{status: 503}, {status: 503}}, refs(1, 10), nil, "AI service server error"},
		{"first result kept", []followUpReply{{content: full(1, 2)}, {status: 503}}, refs(3, 10), refs(1, 2), ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ai := &fakeFollowUpAI{replies: tc.replies}
			got, err := ai.service(t).Analyze(context.Background(), followUpChats(10))
			var second []string
			if len(ai.calls()) > 1 {
				second = ai.calls()[1]
			}
			if len(ai.calls()) > 2 || !reflect.DeepEqual(second, tc.second) {
				t.Fatalf("asked %v", ai.calls())
			}
			if tc.ok == nil {
				if err == nil || AIErrorMessage(err) != tc.message {
					t.Fatalf("error %v", err)
				}
				return
			}
			var ok []string
			for i, chat := range got {
				if chat.Ref != fmt.Sprint("c", i+1) {
					t.Fatalf("order %+v", got)
				}
				if chat.Status == "ok" {
					ok = append(ok, chat.Ref)
				}
			}
			if err != nil || len(got) != 10 || !reflect.DeepEqual(ok, tc.ok) {
				t.Fatalf("ok %v, error %v", ok, err)
			}
		})
	}
}

func TestFollowUpAnalysisSendsLocalTimes(t *testing.T) {
	ai := &fakeFollowUpAI{replies: []followUpReply{{content: followUpAnswer(followUpEntry("c1"))}}}
	req := followUpChats(1)
	req.Chats[0].Messages = append(req.Chats[0].Messages, FollowUpMessage{Ref: "m4", At: followUpNow, FromMe: true, Media: "document"})
	if _, err := ai.service(t).Analyze(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	want := `{"timeZone":"Asia/Singapore","now":"2026-03-12 Thursday 17:00","chats":[{"ref":"c1","messages":[` +
		`{"ref":"m1","from":"customer","time":"2026-03-11 Wednesday 15:00","text":"order 1"},` +
		`{"ref":"m2","from":"seller","time":"2026-03-11 Wednesday 15:00","text":"ok"},` +
		`{"ref":"m3","from":"customer","time":"2026-03-11 Wednesday 15:00","text":"thanks"},` +
		`{"ref":"m4","from":"seller","time":"2026-03-11 Wednesday 15:00","media":"document"}]}]}`
	if ai.bodies[0] != want {
		t.Fatalf("sent %s", ai.bodies[0])
	}
}
