package services_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/handlers/extension"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestAssistantAnalyze(t *testing.T) {
	logger.Initialize(logger.Config{Level: "ERROR"})
	const reply = `{"type":"reply","replyContent":"Ready"}`
	const workflow = `{"type":"workflow","workflowId":"lookup"}`
	for _, tc := range []struct {
		name, output, want string
	}{
		{"plain", reply, "Ready"},
		{"fenced", "```json\n" + reply + "\n```", "Ready"},
		{"prefixed", "Result: " + reply, "Ready"},
		{"prefixed nested", "Result: " + `{"type":"reply","replyContent":{"message":"Use {a {b {c}}} and \"quotes\""}}`, `Use {a {b {c}}} and "quotes"`},
		{"multiline", `{"type":"reply","replyContent":"One` + "\r\n\t" + `Two"}`, "One\n\tTwo"},
		{"send workflow", workflow, "lookup"},
		{"forced workflow", workflow, ""},
		{"broken workflow", `{"type":"workflow","workflowId":"look` + "\n" + `up"}`, ""},
		{"duplicate workflow", `{"type":"workflow","workflowId":"first","workflowId":"second"}`, ""},
		{"mixed workflow", `{"type":"workflow","workflowId":"lookup","replyContent":"Ready"}`, ""},
		{"missing content", `{"type":"reply"}`, ""},
		{"empty", "", ""},
		{"whitespace", `{"type":"reply","replyContent":"  "}`, ""},
		{"prose", "Ready", ""},
		{"concatenation", `{"type":"reply","replyContent":"One" + "Two"}`, ""},
		{"unknown", `{"type":"skip","replyContent":"Ready"}`, ""},
		{"mixed", `{"type":"reply","replyContent":"Ready","workflowId":"lookup"}`, ""},
		{"routed", `{"type":"reply","replyContent":{"message":"Ready","to":["other"]}}`, ""},
		{"serialized workflow", `{"type":"reply","replyContent":"{\"type\":\"workflow\",\"workflowId\":\"lookup\"}"}`, ""},
		{"nested workflow", `{"type":"reply","replyContent":` + workflow + `}`, ""},
		{"array", "[" + reply + "]", ""},
		{"truncated wrapper", `{"error":` + reply, ""},
		{"multiple", reply + workflow, ""},
		{"duplicate type", `{"type":"workflow","type":"reply","replyContent":"Ready"}`, ""},
		{"offline", `{"type":"reply","replyContent":"OFFLINE"}`, ""},
		{"provider refusal", reply, ""},
		{"truncated completion", reply, ""},
		{"provider unavailable", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if tc.name == "provider unavailable" {
					w.WriteHeader(http.StatusServiceUnavailable)
					return
				}
				message := gin.H{"role": "assistant", "content": tc.output}
				if tc.name == "provider refusal" {
					message["refusal"] = "declined"
				}
				finish := "stop"
				if tc.name == "truncated completion" {
					finish = "length"
				}
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(gin.H{"choices": []gin.H{{"message": message, "finish_reason": finish}}})
			}))
			defer provider.Close()
			service := services.NewAIAssistantService("fixture", provider.URL, "fixture")
			handler := extension.NewAIAssistantHandler(service, nil)
			body := `{"chatId":"fixture","messageText":"Test","forceReply":true,"round":1,"maxRounds":1}`
			if strings.HasSuffix(tc.name, " workflow") && tc.name != "forced workflow" {
				body = `{"chatId":"fixture","messageText":"Test"}`
			}
			rec := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/api/user/ai/assistant/analyze", strings.NewReader(body))
			handler.Analyze(ctx)
			if calls.Load() != 1 {
				t.Errorf("provider calls = %d, want 1", calls.Load())
			}
			var envelope struct {
				Code int
				Data services.AIAssistantResult
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
				t.Fatal(err)
			}
			if tc.want == "" {
				if rec.Code != 500 || envelope.Data.Type != "" {
					t.Fatalf("expected failure, got %d %s", rec.Code, rec.Body)
				}
				return
			}
			want := services.AIAssistantResult{Type: "reply", ReplyContent: tc.want}
			if tc.name == "send workflow" {
				want = services.AIAssistantResult{Type: "workflow", WorkflowID: tc.want}
			}
			if rec.Code != 200 || envelope.Code != 0 || envelope.Data != want {
				t.Fatalf("got %d %s, want %+v", rec.Code, rec.Body, want)
			}
		})
	}
}

func TestForcedReplyKnowledge(t *testing.T) {
	logger.Initialize(logger.Config{Level: "ERROR"})
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Messages []struct{ Role, Content string }
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		var prompt string
		for _, m := range request.Messages {
			if m.Role == "user" {
				prompt = m.Content
			}
		}
		for _, answer := range []string{"text-absent", "text-null", "text-empty", "text-blank"} {
			if !strings.Contains(prompt, answer) {
				t.Errorf("missing text answer %q", answer)
			}
		}
		if strings.Contains(prompt, "excluded-") {
			t.Error("workflow or malformed entry leaked into the draft prompt")
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(gin.H{"choices": []gin.H{{"message": gin.H{
			"role": "assistant", "content": `{"type":"reply","replyContent":"Ready"}`,
		}, "finish_reason": "stop"}}})
	}))
	defer provider.Close()
	service := services.NewAIAssistantService("fixture", provider.URL, "fixture")
	_, err := service.AnalyzeAndDecide(t.Context(), services.AIAssistantAnalyzeRequest{
		MessageText: "Question", ForceReply: true,
		KnowledgeBase: []map[string]interface{}{
			{"answer": "text-absent"},
			{"answer": "text-null", "workflowId": nil},
			{"answer": "text-empty", "answerType": "text", "workflowId": ""},
			{"answer": "text-blank", "workflowId": " \t "},
			{"answer": "excluded-type", "type": "workflow"},
			{"answer": "excluded-answer", "answerType": "workflow", "workflowId": ""},
			{"answer": "excluded-id", "workflowId": " lookup "},
			{"answer": "excluded-invalid", "workflowId": 123},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
}
