package services

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"runtime/debug"
	"strings"

	"github.com/openai/openai-go"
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
	if req.MessageText == "" {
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

	// Debug logging
	logger.Info("AI Assistant request params", map[string]interface{}{
		"model":              s.model,
		"maxTokens":          prompts.AIAssistantMaxTokens,
		"systemPromptLength": len(systemPrompt),
		"userMessageLength":  len(userMessage),
		"systemPrompt":       systemPrompt,
		"userMessage":        userMessage,
	})

	resp, err := s.client.Chat.Completions.New(ctx, params)
	if err != nil {
		return AIAssistantResult{}, fmt.Errorf("AI API error: %w", err)
	}

	if len(resp.Choices) == 0 {
		return AIAssistantResult{}, fmt.Errorf("no response from AI service")
	}

	aiResponse := resp.Choices[0].Message.Content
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
			if entryType == "workflow" {
				workflows = append(workflows, entry)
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

	message.WriteString("Analyze the current message and decide whether to reply directly or execute a workflow.")

	return message.String()
}

// parseAIResponse parses the AI response and handles force reply
func (s *aiAssistantService) parseAIResponse(aiResponse string, forceReply bool) (AIAssistantResult, error) {
	// Try to parse as JSON
	parsed, err := s.extractJSON(aiResponse)
	if err != nil {
		return AIAssistantResult{}, fmt.Errorf("failed to extract JSON: %w", err)
	}

	// Validate response structure
	typeValue, ok := parsed["type"].(string)
	if !ok || typeValue == "" {
		return AIAssistantResult{}, fmt.Errorf("missing or invalid 'type' field")
	}

	// If forceReply is true, override workflow decisions
	if forceReply && typeValue == "workflow" {
		return AIAssistantResult{
			Type:         "reply",
			ReplyContent: "Thank you for your patience. Based on my analysis, here is what I can help you with.",
			Reasoning:    "Forced direct reply on final round",
		}, nil
	}

	result := AIAssistantResult{
		Type:      typeValue,
		Reasoning: "",
	}

	// Extract reply content if type is reply
	if typeValue == "reply" {
		replyContent, ok := parsed["replyContent"].(string)
		if !ok || replyContent == "" {
			return AIAssistantResult{}, fmt.Errorf("missing 'replyContent' field for reply type")
		}
		result.ReplyContent = replyContent
	}

	// Extract workflow ID if type is workflow
	if typeValue == "workflow" {
		workflowID, ok := parsed["workflowId"].(string)
		if !ok || workflowID == "" {
			return AIAssistantResult{}, fmt.Errorf("missing 'workflowId' field for workflow type")
		}
		result.WorkflowID = workflowID
	}

	// Extract reasoning if available
	if reasoning, ok := parsed["reasoning"].(string); ok {
		result.Reasoning = reasoning
	}

	return result, nil
}

// extractJSON extracts JSON from AI response (reused from AITranslatorService)
func (s *aiAssistantService) extractJSON(response string) (map[string]interface{}, error) {
	response = strings.TrimSpace(response)

	// Try direct parsing with sanitization
	{
		clean := s.sanitizeJSONStrings(response)
		var result map[string]interface{}
		if err := json.Unmarshal([]byte(clean), &result); err == nil {
			return result, nil
		}
	}

	// Try markdown code block
	codeBlockRe := regexp.MustCompile("```(?:json)?\\s*([\\s\\S]*?)```")
	codeMatches := codeBlockRe.FindStringSubmatch(response)
	if len(codeMatches) > 1 {
		jsonStr := strings.TrimSpace(codeMatches[1])
		jsonStr = s.sanitizeJSONStrings(jsonStr)

		var candidate map[string]interface{}
		if err := json.Unmarshal([]byte(jsonStr), &candidate); err == nil {
			return candidate, nil
		}
	}

	// Try regex extraction
	re := regexp.MustCompile(`(?s)\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}`)
	matches := re.FindAllString(response, -1)

	for _, match := range matches {
		jsonStr := s.sanitizeJSONStrings(match)

		var candidate map[string]interface{}
		if err := json.Unmarshal([]byte(jsonStr), &candidate); err == nil {
			return candidate, nil
		}
	}

	return nil, fmt.Errorf("no valid JSON found in response")
}

// sanitizeJSONStrings sanitizes JSON strings (reused from AITranslatorService)
func (s *aiAssistantService) sanitizeJSONStrings(str string) string {
	re := regexp.MustCompile(`"([^"\\]*(\\.[^"\\]*)*)"`)
	return re.ReplaceAllStringFunc(str, func(s string) string {
		inside := s[1 : len(s)-1]
		inside = strings.ReplaceAll(inside, "\r\n", `\n`)
		inside = strings.ReplaceAll(inside, "\n", `\n`)
		inside = strings.ReplaceAll(inside, "\r", `\n`)
		return `"` + inside + `"`
	})
}
