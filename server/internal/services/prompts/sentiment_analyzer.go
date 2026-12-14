package prompts

import (
	"fmt"
)

// SentimentAnalyzerPrompt implements the Prompt interface for sentiment analysis
// This demonstrates a different prompt with different parameter requirements
type SentimentAnalyzerPrompt struct {
	BasePrompt
}

func NewSentimentAnalyzerPrompt() *SentimentAnalyzerPrompt {
	return &SentimentAnalyzerPrompt{
		BasePrompt: BasePrompt{
			name:        "sentiment_analyzer",
			description: "Analyzes sentiment of messages and returns emotional tone classification",
		},
	}
}

func (p *SentimentAnalyzerPrompt) Template() string {
	return `You are an AI sentiment analysis assistant.

### Task Description
Analyze the emotional tone of the incoming message and classify it.

### Output Format
Return a JSON object with this format:
{
  "sentiment": "positive|negative|neutral",
  "confidence": 0.0-1.0,
  "emotions": ["emotion1", "emotion2"],
  "explanation": "brief explanation"
}

### Message to Analyze:
{{.MessageText}}

### Context (if available):
{{range .HistoryMessages}}
- {{.body}}
{{end}}
`
}

func (p *SentimentAnalyzerPrompt) Validate(data map[string]interface{}) error {
	// Sentiment analyzer requires message text
	if _, exists := data["MessageText"]; !exists {
		if _, exists := data["messageText"]; !exists {
			if _, exists := data["incomingMessage"]; !exists {
				return fmt.Errorf("messageText or incomingMessage is required")
			}
		}
	}
	return nil
}

func (p *SentimentAnalyzerPrompt) Execute(data map[string]interface{}) (string, error) {
	return p.BasePrompt.Execute(data)
}

// BuildPromptData implements prompt-specific parameter extraction
// Sentiment analyzer has different needs than quotation extractor
func (p *SentimentAnalyzerPrompt) BuildPromptData(requestData map[string]interface{}) (map[string]interface{}, error) {
	promptData := map[string]interface{}{
		"MessageText":     "",
		"HistoryMessages": []map[string]interface{}{},
	}

	// Extract message text - sentiment analyzer only needs the text
	if messageText, ok := requestData["messageText"].(string); ok && messageText != "" {
		promptData["MessageText"] = messageText
	} else if messageText, ok := requestData["MessageText"].(string); ok && messageText != "" {
		promptData["MessageText"] = messageText
	} else {
		// Extract from incomingMessage (can be ChatMessage object or string)
		if incomingMsg, ok := requestData["incomingMessage"]; ok && incomingMsg != nil {
			if msgObj, ok := incomingMsg.(map[string]interface{}); ok {
				if body, ok := msgObj["body"].(string); ok && body != "" {
					promptData["MessageText"] = body
				}
			} else if msgStr, ok := incomingMsg.(string); ok && msgStr != "" {
				promptData["MessageText"] = msgStr
			}
		}
	}

	// Extract history messages - sentiment benefits from context
	if historyMsgs, ok := requestData["historyMessages"].([]map[string]interface{}); ok && len(historyMsgs) > 0 {
		promptData["HistoryMessages"] = historyMsgs
	} else if historyMsgs, ok := requestData["HistoryMessages"].([]map[string]interface{}); ok && len(historyMsgs) > 0 {
		promptData["HistoryMessages"] = historyMsgs
	} else if contextMsgs, ok := requestData["contextMessages"].([]map[string]interface{}); ok && len(contextMsgs) > 0 {
		promptData["HistoryMessages"] = contextMsgs
	} else if contextMsgs, ok := requestData["ContextMessages"].([]map[string]interface{}); ok && len(contextMsgs) > 0 {
		promptData["HistoryMessages"] = contextMsgs
	}

	return promptData, nil
}

// ExecuteWithMessages returns system and user messages for ChatCompletion
func (p *SentimentAnalyzerPrompt) ExecuteWithMessages(data map[string]interface{}) (systemPrompt string, userPrompt string, err error) {
	// Build prompt data using custom logic
	promptData, err := p.BuildPromptData(data)
	if err != nil {
		return "", "", fmt.Errorf("failed to build prompt data: %w", err)
	}

	// For sentiment analyzer, use template as system prompt
	systemPrompt = p.Template()
	userPrompt = fmt.Sprintf("Message: %s", promptData["MessageText"])

	return systemPrompt, userPrompt, nil
}