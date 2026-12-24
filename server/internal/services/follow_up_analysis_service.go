package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"
	_ "time/tzdata" // Device time zones must resolve on every host.
	"unicode/utf8"

	"github.com/openai/openai-go"
	"github.com/openai/openai-go/option"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/prompts"
)

const (
	followUpMaxChats       = 10
	followUpMaxMessages    = 20
	followUpMaxMessageText = 500
	followUpMaxChatText    = 4000
	followUpMaxSuggestions = 2
	followUpMaxAction      = 80
	followUpMaxTokens      = 4000
	followUpRetryChats     = 5
	followUpHorizon        = 370 * 24 * time.Hour
	followUpDefaultHour    = 10
	followUpTimeLayout     = "2006-01-02 Monday 15:04"
)

// The second call ends at the earlier of its own limit and the total.
var (
	followUpCallLimit  = 24 * time.Second
	followUpTotalLimit = 48 * time.Second
)

var (
	// ErrFollowUpRequest carries no detail, so an answer cannot repeat chat text.
	ErrFollowUpRequest = errors.New("invalid follow-up analysis request")

	// errFollowUpIncomplete marks an answer that was refused or cut off.
	errFollowUpIncomplete = errors.New("the AI service declined or did not complete the response")
	errFollowUpUnusable   = errors.New("the AI answer has no usable result")

	followUpRef = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9]{0,15}$`)
)

// FollowUpMessage is one message under a neutral reference. It has a text, or the type of a
// message whose content stays on the device.
type FollowUpMessage struct {
	Ref    string
	FromMe bool
	At     time.Time
	Text   string
	Media  string
}

type FollowUpChat struct {
	Ref      string
	Messages []FollowUpMessage
}

type FollowUpRequest struct {
	Now      time.Time
	Location *time.Location
	Locale   string
	Chats    []FollowUpChat
}

type FollowUpSuggestion struct {
	Kind      string `json:"kind"`
	Action    string `json:"action"`
	DueAt     *int64 `json:"dueAt"`
	DateOnly  bool   `json:"dateOnly"`
	SourceRef string `json:"sourceRef"`
}

type FollowUpChatResult struct {
	Ref         string               `json:"ref"`
	Status      string               `json:"status"`
	Suggestions []FollowUpSuggestion `json:"suggestions"`
}

// FollowUpAnalysisService finds requests, dates and promises in the chats a user selected.
// It never stores or logs chat text, the action texts or the AI answer.
type FollowUpAnalysisService interface {
	// Analyze returns every chat in request order. It fails when no chat has a result.
	Analyze(ctx context.Context, req FollowUpRequest) ([]FollowUpChatResult, error)
}

type followUpAnalysisService struct {
	client *openai.Client
	model  string
}

func NewFollowUpAnalysisService(apiKey, baseURL, model string) FollowUpAnalysisService {
	if model == "" {
		model = prompts.DOUBAO_FLASH
	}
	return &followUpAnalysisService{client: prompts.GetOpenAIClient(apiKey, baseURL), model: model}
}

// ParseFollowUpRequest accepts exactly the documented body.
func ParseFollowUpRequest(body []byte, now time.Time) (FollowUpRequest, error) {
	// Pointers tell a missing or null field from an empty one.
	var raw struct {
		TimeZone *string         `json:"timeZone"`
		Locale   json.RawMessage `json:"locale"`
		Chats    []struct {
			Ref      *string `json:"ref"`
			Messages []struct {
				Ref    *string         `json:"ref"`
				FromMe *bool           `json:"fromMe"`
				At     *int64          `json:"at"`
				Text   json.RawMessage `json:"text"`
				Media  json.RawMessage `json:"media"`
			} `json:"messages"`
		} `json:"chats"`
	}
	fail := func() (FollowUpRequest, error) { return FollowUpRequest{}, ErrFollowUpRequest }
	if decodeStrict(body, &raw) != nil || raw.TimeZone == nil ||
		len(raw.Chats) == 0 || len(raw.Chats) > followUpMaxChats {
		return fail()
	}
	// LoadLocation also accepts "" and "Local", which mean the server's zone.
	if *raw.TimeZone == "" || strings.EqualFold(*raw.TimeZone, "local") {
		return fail()
	}
	location, err := time.LoadLocation(*raw.TimeZone)
	if err != nil {
		return fail()
	}
	req := FollowUpRequest{Now: now, Location: location, Locale: "en"}
	switch string(raw.Locale) {
	case "":
	case `"en"`, `"zh"`, `"es"`, `"pt"`:
		req.Locale = strings.Trim(string(raw.Locale), `"`)
	default:
		return fail()
	}

	earliest, latest := now.Add(-9*24*time.Hour), now.Add(time.Hour)
	chatRefs := map[string]bool{}
	for _, c := range raw.Chats {
		if c.Ref == nil || !followUpRef.MatchString(*c.Ref) || chatRefs[*c.Ref] ||
			len(c.Messages) == 0 || len(c.Messages) > followUpMaxMessages {
			return fail()
		}
		chatRefs[*c.Ref] = true
		chat := FollowUpChat{Ref: *c.Ref}
		messageRefs := map[string]bool{}
		total := 0
		for i, m := range c.Messages {
			if m.Ref == nil || m.FromMe == nil || m.At == nil ||
				!followUpRef.MatchString(*m.Ref) || messageRefs[*m.Ref] {
				return fail()
			}
			messageRefs[*m.Ref] = true
			text, media, ok := followUpContent(m.Text, m.Media)
			if !ok {
				return fail()
			}
			length := utf8.RuneCountInString(text)
			total += length
			at := time.UnixMilli(*m.At)
			if length > followUpMaxMessageText || total > followUpMaxChatText ||
				at.Before(earliest) || at.After(latest) || (i > 0 && at.Before(chat.Messages[i-1].At)) {
				return fail()
			}
			chat.Messages = append(chat.Messages, FollowUpMessage{Ref: *m.Ref, FromMe: *m.FromMe, At: at, Text: text, Media: media})
		}
		if total == 0 {
			// Without any text there is nothing to cite.
			return fail()
		}
		req.Chats = append(req.Chats, chat)
	}
	return req, nil
}

// followUpContent accepts a text that is not blank or a known media type, never both.
func followUpContent(rawText, rawMedia json.RawMessage) (text, media string, ok bool) {
	if rawMedia == nil {
		// null leaves the text empty.
		err := json.Unmarshal(rawText, &text)
		return text, "", err == nil && strings.TrimSpace(text) != ""
	}
	switch string(rawMedia) {
	case `"image"`, `"audio"`, `"video"`, `"document"`:
		return "", strings.Trim(string(rawMedia), `"`), rawText == nil
	}
	return "", "", false
}

// decodeStrict accepts one JSON value with known fields only.
func decodeStrict(data []byte, target any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(target); err != nil {
		return err
	}
	if _, err := dec.Token(); err != io.EOF {
		return errFollowUpUnusable
	}
	return nil
}

func (s *followUpAnalysisService) Analyze(ctx context.Context, req FollowUpRequest) (_ []FollowUpChatResult, err error) {
	start := time.Now()
	calls := 0
	results := map[string][]FollowUpSuggestion{}
	defer func() {
		if recover() != nil {
			// The panic value can hold chat text. The log entry has the stack trace.
			logger.Error("Follow-up analysis panicked")
			err = errFollowUpUnusable
		}
		fields := map[string]interface{}{
			"model": s.model, "totalCount": len(req.Chats), "count": len(results), "attempts": calls,
			"elapsed": time.Since(start).Milliseconds(),
		}
		if err != nil {
			fields["error"] = AIErrorMessage(err)
		}
		logger.Info("Follow-up analysis finished", fields)
	}()

	ctx, cancel := context.WithTimeout(ctx, followUpTotalLimit)
	defer cancel()

	pending := req.Chats
	var lastErr error
	for calls < 2 && len(pending) > 0 && ctx.Err() == nil {
		calls++
		found, callErr := s.ask(ctx, req, pending)
		lastErr = callErr
		for ref, suggestions := range found {
			results[ref] = suggestions
		}
		var missing []FollowUpChat
		for _, chat := range pending {
			if _, ok := results[chat.Ref]; !ok {
				missing = append(missing, chat)
			}
		}
		pending = missing
		// The same ten chats would be too slow or too long again.
		if (errors.Is(callErr, errFollowUpIncomplete) || errors.Is(callErr, context.DeadlineExceeded)) &&
			len(pending) > followUpRetryChats {
			pending = pending[:followUpRetryChats]
		}
	}
	if len(results) == 0 {
		if lastErr == nil {
			lastErr = errFollowUpUnusable
		}
		return nil, lastErr
	}

	out := make([]FollowUpChatResult, 0, len(req.Chats))
	for _, chat := range req.Chats {
		result := FollowUpChatResult{Ref: chat.Ref, Status: "failed", Suggestions: []FollowUpSuggestion{}}
		if suggestions, ok := results[chat.Ref]; ok {
			result.Status, result.Suggestions = "ok", suggestions
		}
		out = append(out, result)
	}
	return out, nil
}

// ask sends one AI call and returns the valid results by chat.
func (s *followUpAnalysisService) ask(ctx context.Context, req FollowUpRequest, chats []FollowUpChat) (map[string][]FollowUpSuggestion, error) {
	ctx, cancel := context.WithTimeout(ctx, followUpCallLimit)
	defer cancel()

	input, err := followUpInput(req, chats)
	if err != nil {
		return nil, errFollowUpUnusable
	}
	start := time.Now()
	resp, err := s.client.Chat.Completions.New(ctx, openai.ChatCompletionNewParams{
		Messages: []openai.ChatCompletionMessageParamUnion{
			openai.SystemMessage(prompts.FollowUpPrompt(req.Locale)),
			openai.UserMessage(input),
		},
		Model:       openai.ChatModel(s.model),
		MaxTokens:   openai.Int(followUpMaxTokens),
		Temperature: openai.Float(0),
	}, option.WithMaxRetries(0))
	if err != nil {
		if ctx.Err() != nil {
			return nil, context.DeadlineExceeded
		}
		return nil, err
	}
	logger.Info(fmt.Sprintf("Follow-up analysis call used %d input and %d output tokens", resp.Usage.PromptTokens, resp.Usage.CompletionTokens),
		map[string]interface{}{"model": s.model, "count": len(chats), "elapsed": time.Since(start).Milliseconds()})
	if len(resp.Choices) == 0 {
		return nil, errFollowUpUnusable
	}
	choice := resp.Choices[0]
	if choice.Message.Refusal != "" || len(choice.Message.ToolCalls) != 0 ||
		(choice.FinishReason != "" && choice.FinishReason != "stop") {
		return nil, errFollowUpIncomplete
	}
	return parseFollowUpAnswer(choice.Message.Content, req.Location, chats)
}

// followUpInput gives the AI local times, so it never has to calculate with epochs.
func followUpInput(req FollowUpRequest, chats []FollowUpChat) (string, error) {
	type message struct {
		Ref   string `json:"ref"`
		From  string `json:"from"`
		Time  string `json:"time"`
		Text  string `json:"text,omitempty"`
		Media string `json:"media,omitempty"`
	}
	type chat struct {
		Ref      string    `json:"ref"`
		Messages []message `json:"messages"`
	}
	input := struct {
		TimeZone string `json:"timeZone"`
		Now      string `json:"now"`
		Chats    []chat `json:"chats"`
	}{TimeZone: req.Location.String(), Now: req.Now.In(req.Location).Format(followUpTimeLayout)}
	for _, c := range chats {
		item := chat{Ref: c.Ref}
		for _, m := range c.Messages {
			from := "customer"
			if m.FromMe {
				from = "seller"
			}
			item.Messages = append(item.Messages, message{m.Ref, from, m.At.In(req.Location).Format(followUpTimeLayout), m.Text, m.Media})
		}
		input.Chats = append(input.Chats, item)
	}
	data, err := json.Marshal(input)
	return string(data), err
}

type followUpAnswerItem struct {
	Kind      string  `json:"kind"`
	Action    string  `json:"action"`
	Day       *string `json:"day"`
	Time      *string `json:"time"`
	SourceRef string  `json:"sourceRef"`
}

func parseFollowUpAnswer(content string, loc *time.Location, chats []FollowUpChat) (map[string][]FollowUpSuggestion, error) {
	content = strings.TrimSpace(content)
	if strings.HasPrefix(content, "```") {
		content = strings.TrimPrefix(strings.TrimPrefix(content, "```"), "json")
		content = strings.TrimSuffix(strings.TrimSpace(content), "```")
	}
	var answer struct {
		Chats []json.RawMessage `json:"chats"`
	}
	if decodeStrict([]byte(content), &answer) != nil {
		return nil, errFollowUpUnusable
	}
	byRef := map[string]FollowUpChat{}
	for _, chat := range chats {
		byRef[chat.Ref] = chat
	}
	results := map[string][]FollowUpSuggestion{}
	seen := map[string]bool{}
	for _, raw := range answer.Chats {
		var entry struct {
			Ref         string                `json:"ref"`
			Suggestions *[]followUpAnswerItem `json:"suggestions"`
		}
		err := decodeStrict(raw, &entry)
		chat, known := byRef[entry.Ref]
		if !known {
			continue
		}
		if seen[entry.Ref] {
			// Two entries for one chat contradict each other.
			delete(results, entry.Ref)
			continue
		}
		seen[entry.Ref] = true
		if err != nil || entry.Suggestions == nil {
			continue
		}
		suggestions := validFollowUps(*entry.Suggestions, chat, loc)
		if len(suggestions) > 0 || len(*entry.Suggestions) == 0 {
			results[entry.Ref] = suggestions
		}
	}
	if len(results) == 0 {
		return nil, errFollowUpUnusable
	}
	return results, nil
}

// validFollowUps drops everything that is not tied to a message of this same chat.
func validFollowUps(items []followUpAnswerItem, chat FollowUpChat, loc *time.Location) []FollowUpSuggestion {
	sources := map[string]FollowUpMessage{}
	for _, m := range chat.Messages {
		// The user checks a suggestion against the cited text, so media cannot be cited.
		if m.Media == "" {
			sources[m.Ref] = m
		}
	}
	out := []FollowUpSuggestion{}
	for _, item := range items {
		source, ok := sources[item.SourceRef]
		action := strings.Join(strings.Fields(item.Action), " ")
		length := utf8.RuneCountInString(action)
		if !ok || length == 0 || length > followUpMaxAction ||
			(item.Kind != "request" && item.Kind != "appointment" && item.Kind != "promise") {
			continue
		}
		due, dateOnly, ok := followUpDue(item.Day, item.Time, source.At, loc)
		if !ok {
			continue
		}
		delete(sources, item.SourceRef)
		out = append(out, FollowUpSuggestion{item.Kind, action, due, dateOnly, item.SourceRef})
		if len(out) == followUpMaxSuggestions {
			break
		}
	}
	return out
}

// followUpDue turns a local day and time into an instant. It returns no instant when the time is
// unclear and ok=false when the values are not a day or a time at all.
func followUpDue(day, clock *string, sent time.Time, loc *time.Location) (due *int64, dateOnly bool, ok bool) {
	wall := time.Time{}
	if clock != nil {
		parsed, err := time.Parse("15:04", *clock)
		if err != nil {
			return nil, false, false
		}
		wall = parsed
	}
	if day == nil {
		return nil, false, true
	}
	date, err := time.Parse("2006-01-02", *day)
	if err != nil {
		return nil, false, false
	}
	dateOnly = clock == nil
	hour, minute := wall.Hour(), wall.Minute()
	if dateOnly {
		hour, minute = followUpDefaultHour, 0
	}
	at, single := localInstant(date, hour, minute, loc)
	local := sent.In(loc)
	if dateOnly && single && at.Before(sent) && local.Format(time.DateOnly) == *day {
		// "Today" sent after 10:00 still means today.
		at = sent
	}
	if !single || at.Before(sent) || at.After(sent.Add(followUpHorizon)) {
		return nil, false, true
	}
	ms := at.UnixMilli()
	return &ms, dateOnly, true
}

// localInstant finds the one instant with this wall time. A clock change can skip or repeat it.
func localInstant(date time.Time, hour, minute int, loc *time.Location) (time.Time, bool) {
	wall := time.Date(date.Year(), date.Month(), date.Day(), hour, minute, 0, 0, time.UTC)
	var found []time.Time
	for _, near := range []time.Duration{-24 * time.Hour, 24 * time.Hour} {
		_, offset := wall.Add(near).In(loc).Zone()
		at := wall.Add(-time.Duration(offset) * time.Second)
		if at.In(loc).Format("2006-01-02 15:04") == wall.Format("2006-01-02 15:04") &&
			(len(found) == 0 || !found[0].Equal(at)) {
			found = append(found, at)
		}
	}
	if len(found) != 1 {
		return time.Time{}, false
	}
	return found[0], true
}
