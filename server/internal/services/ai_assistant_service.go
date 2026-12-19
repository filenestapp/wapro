package services

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"runtime/debug"
	"strings"

	"github.com/openai/openai-go"
	"github.com/openai/openai-go/option"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/prompts"
)

type AIAssistantService interface {
	AnalyzeAndDecide(ctx context.Context, req AIAssistantAnalyzeRequest) (AIAssistantResult, error)
	HealthCheck(ctx context.Context) error
}

type aiAssistantService struct {
	client *openai.Client
	model  string
}

type AIAssistantAnalyzeRequest struct {
	ChatID             string                   `json:"chatId"`
	MessageText        string                   `json:"messageText"`
	ContextMessages    []map[string]interface{} `json:"contextMessages"`
	KnowledgeBase      []map[string]interface{} `json:"knowledgeBase"`
	Round              int                      `json:"round"`
	MaxRounds          int                      `json:"maxRounds"`
	LastWorkflowResult any                      `json:"lastWorkflowResult"`
	ForceReply         bool                     `json:"forceReply"`
	BotInfo            *AIAssistantBotInfo      `json:"botInfo,omitempty"`
	AutoReplyFallback  *AIAssistantFallback     `json:"autoReplyFallback,omitempty"`
}

type AIAssistantBotInfo struct {
	Role           string `json:"role,omitempty"`
	WorkContent    string `json:"workContent,omitempty"`
	AdditionalInfo string `json:"additionalInfo,omitempty"`
}

type AIAssistantFallback struct {
	Source  string `json:"source,omitempty"`
	Message string `json:"message,omitempty"`
}

type AIAssistantResult struct {
	Type         string `json:"type"`                   // "reply" or "workflow"
	ReplyContent string `json:"replyContent,omitempty"` // if type=reply
	WorkflowID   string `json:"workflowId,omitempty"`   // if type=workflow
	Reasoning    string `json:"reasoning,omitempty"`    // why this decision
}

// Prompt templates are now centralized in prompts.go

func NewAIAssistantService(apiKey, baseURL, model string) AIAssistantService {
	if model == "" {
		model = prompts.DOUBAO_FLASH // Default to DOUBAO_FLASH
	}

	client := prompts.GetOpenAIClient(apiKey, baseURL)

	return &aiAssistantService{
		client: client,
		model:  model,
	}
}

func (s *aiAssistantService) AnalyzeAndDecide(ctx context.Context, req AIAssistantAnalyzeRequest) (_ AIAssistantResult, err error) {
	// Panic recovery to prevent WebSocket disconnection on unexpected errors
	defer func() {
		if r := recover(); r != nil {
			// Log the panic with stack trace
			logger.Error("AI Assistant panic recovered", map[string]interface{}{
				"panic": r,
				"stack": string(debug.Stack()),
			})
			// Return error to client instead of crashing
			err = fmt.Errorf("internal service error: %v", r)
		}
	}()

	// Validate request
	if strings.TrimSpace(req.MessageText) == "" {
		return AIAssistantResult{}, fmt.Errorf("messageText cannot be empty")
	}

	if req.Round <= 0 {
		req.Round = 1
	}

	if req.MaxRounds <= 0 {
		req.MaxRounds = 5
	}

	// Build system prompt
	systemPrompt := s.buildSystemPrompt(req)

	// Build user message
	userMessage := s.buildUserMessage(req)

	// Call AI API
	params := openai.ChatCompletionNewParams{
		Messages: []openai.ChatCompletionMessageParamUnion{
			openai.SystemMessage(systemPrompt),
			openai.UserMessage(userMessage),
		},
		Model:     openai.ChatModel(s.model),
		MaxTokens: openai.Int(int64(prompts.AIAssistantMaxTokens)),
	}

	// Debug logging (metadata only; never log customer chat content or system prompts)
	logger.Info("AI Assistant request params", map[string]interface{}{
		"model":              s.model,
		"maxTokens":          prompts.AIAssistantMaxTokens,
		"systemPromptLength": len(systemPrompt),
		"userMessageLength":  len(userMessage),
	})

	resp, err := s.client.Chat.Completions.New(ctx, params, option.WithMaxRetries(0))
	if err != nil {
		return AIAssistantResult{}, fmt.Errorf("AI API error: %w", err)
	}

	if len(resp.Choices) == 0 {
		return AIAssistantResult{}, fmt.Errorf("no response from AI service")
	}

	choice := resp.Choices[0]
	if choice.Message.Refusal != "" || len(choice.Message.ToolCalls) != 0 ||
		(choice.FinishReason != "" && choice.FinishReason != "stop") {
		return AIAssistantResult{}, fmt.Errorf("AI service declined or did not complete the response")
	}
	aiResponse := choice.Message.Content
	if aiResponse == "" {
		return AIAssistantResult{}, fmt.Errorf("empty response from AI service")
	}

	// Parse AI response
	result, err := s.parseAIResponse(aiResponse, req.ForceReply)
	if err != nil {
		return AIAssistantResult{}, fmt.Errorf("failed to parse AI response: %w", err)
	}

	return result, nil
}

func (s *aiAssistantService) HealthCheck(ctx context.Context) error {
	// Simple health check - service is always configured if initialized
	return nil
}

// buildSystemPrompt builds the system prompt with current context
func (s *aiAssistantService) buildSystemPrompt(req AIAssistantAnalyzeRequest) string {
	prompt := prompts.AIAssistantSystemPrompt
	if req.ForceReply {
		prompt = prompts.AIAssistantDirectPrompt
	}

	// Replace placeholders
	prompt = strings.ReplaceAll(prompt, "{ROUND}", fmt.Sprintf("%d", req.Round))
	prompt = strings.ReplaceAll(prompt, "{MAX_ROUNDS}", fmt.Sprintf("%d", req.MaxRounds))
	prompt = strings.ReplaceAll(prompt, "{MAX_ROUNDS_MINUS_1}", fmt.Sprintf("%d", req.MaxRounds-1))

	// Add last workflow result if available
	lastWorkflowInfo := ""
	if req.LastWorkflowResult != nil {
		resultJSON, _ := json.Marshal(req.LastWorkflowResult)
		lastWorkflowInfo = fmt.Sprintf("Last workflow result: %s", string(resultJSON))
	}
	prompt = strings.ReplaceAll(prompt, "{LAST_WORKFLOW_RESULT}", lastWorkflowInfo)

	return prompt
}

// buildUserMessage builds the user message with context
func (s *aiAssistantService) buildUserMessage(req AIAssistantAnalyzeRequest) string {
	var message strings.Builder

	message.WriteString(fmt.Sprintf("Current message: \"%s\"\n\n", req.MessageText))

	// Add bot information if available
	if req.BotInfo != nil {
		message.WriteString("Bot Information (your role and constraints):\n")
		if req.BotInfo.Role != "" {
			message.WriteString(fmt.Sprintf("- Role: %s\n", req.BotInfo.Role))
		}
		if req.BotInfo.WorkContent != "" {
			message.WriteString(fmt.Sprintf("- Work Content: %s\n", req.BotInfo.WorkContent))
		}
		if req.BotInfo.AdditionalInfo != "" {
			message.WriteString(fmt.Sprintf("- Additional Info: %s\n", req.BotInfo.AdditionalInfo))
		}
		message.WriteString("\n")
	}

	// Add context messages
	if len(req.ContextMessages) > 0 {
		message.WriteString("Recent conversation history:\n")
		for idx, msg := range req.ContextMessages {
			var role string
			if fromMe, ok := msg["fromMe"].(bool); ok && fromMe {
				role = "Assistant"
			} else {
				role = "User"
			}

			body := ""
			if b, ok := msg["body"].(string); ok {
				body = b
			} else if b, ok := msg["body"]; ok && b != nil {
				bodyJSON, _ := json.Marshal(b)
				body = string(bodyJSON)
			}

			if body == "" {
				body = "(media/message)"
			}

			message.WriteString(fmt.Sprintf("%d. %s: %s\n", idx+1, role, body))
		}
		message.WriteString("\n")
	}

	// Add knowledge base
	if len(req.KnowledgeBase) > 0 {
		message.WriteString("Available knowledge base entries:\n\n")

		// Separate workflows and text entries
		var workflows []map[string]interface{}
		var textEntries []map[string]interface{}

		for _, entry := range req.KnowledgeBase {
			entryType, _ := entry["type"].(string)
			if req.ForceReply {
				// Text entries may serialize an unselected workflow as a blank ID.
				id, isString := entry["workflowId"].(string)
				if entry["answerType"] == "workflow" || (entry["workflowId"] != nil && (!isString || strings.TrimSpace(id) != "")) {
					continue
				}
			}
			if entryType == "workflow" {
				if !req.ForceReply {
					workflows = append(workflows, entry)
				}
			} else {
				textEntries = append(textEntries, entry)
			}
		}

		// Display workflows first
		if len(workflows) > 0 {
			message.WriteString("**Available Workflows** (execute these actions):\n")
			for idx, entry := range workflows {
				title := ""
				answer := ""

				if t, ok := entry["title"].(string); ok {
					title = t
				} else if q, ok := entry["question"].(string); ok {
					title = q
				}

				if a, ok := entry["answer"].(string); ok {
					answer = a
				}

				message.WriteString(fmt.Sprintf("  [%d] Workflow: %s\n", idx+1, title))
				if answer != "" {
					message.WriteString(fmt.Sprintf("      Description: %s\n", answer))
				}
			}
			message.WriteString("\n")
		}

		// Display text entries
		if len(textEntries) > 0 {
			message.WriteString("**Knowledge Base** (informational Q&A):\n")
			for idx, entry := range textEntries {
				question := ""
				answer := ""

				if q, ok := entry["question"].(string); ok {
					question = q
				} else if t, ok := entry["title"].(string); ok {
					question = t
				}

				if a, ok := entry["answer"].(string); ok {
					answer = a
				}

				message.WriteString(fmt.Sprintf("  [%d] Q: %s\n", idx+1, question))
				message.WriteString(fmt.Sprintf("      A: %s\n", answer))
			}
		}
		message.WriteString("\n")
	}

	if req.AutoReplyFallback != nil && strings.TrimSpace(req.AutoReplyFallback.Message) != "" {
		source := strings.TrimSpace(req.AutoReplyFallback.Source)
		if source == "" {
			source = "autoReply"
		}

		message.WriteString("Auto-reply fallback knowledge:\n")
		message.WriteString(fmt.Sprintf("- Source: %s\n", source))
		message.WriteString(fmt.Sprintf("- Fallback reply: %s\n", strings.TrimSpace(req.AutoReplyFallback.Message)))
		message.WriteString("- Use this fallback ONLY when the message cannot be answered by a matching knowledge base entry or workflow.\n")
		message.WriteString("- If the fallback is used, adapt it to the user's language and conversation context without changing the core meaning.\n\n")
	}

	// Add workflow result if available
	if req.LastWorkflowResult != nil {
		resultJSON, _ := json.Marshal(req.LastWorkflowResult)
		message.WriteString(fmt.Sprintf("Previous workflow result:\n%s\n\n", string(resultJSON)))
	}

	if req.ForceReply {
		message.WriteString("Return one direct reply as JSON.")
	} else {
		message.WriteString("Analyze the current message and decide whether to reply directly or execute a workflow.")
	}

	return message.String()
}

// Accept a short prose label and a complete optional Markdown fence. Never
// search inside malformed JSON for a decision that happens to parse.
var assistantOutput = regexp.MustCompile("(?is)^(?:[^{\\[}\\]\"`]{1,200}[:：\\n]\\s*)?(?:```(?:json)?\\s*(\\{.*\\})\\s*```|(\\{.*\\}))$")

func (s *aiAssistantService) parseAIResponse(response string, forceReply bool) (AIAssistantResult, error) {
	match := assistantOutput.FindStringSubmatch(strings.TrimSpace(response))
	if match == nil {
		return AIAssistantResult{}, fmt.Errorf("no valid JSON found in response")
	}
	raw := match[1] + match[2]
	repaired := !json.Valid([]byte(raw))
	if repaired {
		raw = s.sanitizeJSONStrings(raw)
		if !json.Valid([]byte(raw)) {
			return AIAssistantResult{}, fmt.Errorf("invalid assistant JSON")
		}
	}

	// Decode only the documented fields. Unmarshal alone silently accepts
	// duplicate keys, including conflicting decisions.
	dec := json.NewDecoder(strings.NewReader(raw))
	dec.Token()
	fields := make(map[string]string)
	for dec.More() {
		key, _ := dec.Token()
		name := key.(string)
		if _, exists := fields[name]; exists {
			return AIAssistantResult{}, fmt.Errorf("duplicate assistant field")
		}
		switch name {
		case "type", "replyContent", "workflowId", "reasoning":
		default:
			return AIAssistantResult{}, fmt.Errorf("unexpected assistant field")
		}
		value, _ := dec.Token()
		// Some models wrap the text in { "message": "..." }. Never
		// promote routing fields, actions or arbitrary nested objects.
		if name == "replyContent" && value == json.Delim('{') {
			key, _ = dec.Token()
			if key != "message" {
				return AIAssistantResult{}, fmt.Errorf("invalid reply object")
			}
			value, _ = dec.Token()
			if end, _ := dec.Token(); end != json.Delim('}') {
				return AIAssistantResult{}, fmt.Errorf("ambiguous reply object")
			}
		}
		text, ok := value.(string)
		if !ok {
			return AIAssistantResult{}, fmt.Errorf("invalid assistant field")
		}
		fields[name] = text
	}
	reply, hasReply := fields["replyContent"]
	workflow, hasWorkflow := fields["workflowId"]
	reply = strings.TrimSpace(reply)
	switch fields["type"] {
	case "reply":
		if !hasWorkflow && reply != "" && !strings.EqualFold(reply, "OFFLINE") &&
			!strings.HasPrefix(reply, "{") && !strings.HasPrefix(reply, "[") && !strings.HasPrefix(reply, "```") {
			return AIAssistantResult{Type: "reply", ReplyContent: reply, Reasoning: fields["reasoning"]}, nil
		}
	case "workflow":
		// An action must be valid as returned, without even whitespace repairs.
		if !forceReply && !repaired && !hasReply && strings.TrimSpace(workflow) != "" &&
			!strings.EqualFold(strings.TrimSpace(workflow), "OFFLINE") {
			return AIAssistantResult{Type: "workflow", WorkflowID: workflow, Reasoning: fields["reasoning"]}, nil
		}
	}
	return AIAssistantResult{}, fmt.Errorf("invalid assistant decision")
}

// Repair only literal line breaks and tabs inside quoted JSON strings.
var assistantStrings = regexp.MustCompile(`"([^"\\]|\\.)*"`)
var assistantEscapes = strings.NewReplacer("\r\n", `\n`, "\r", `\n`, "\n", `\n`, "\t", `\t`)

func (s *aiAssistantService) sanitizeJSONStrings(str string) string {
	return assistantStrings.ReplaceAllStringFunc(str, assistantEscapes.Replace)
}
