package services

import (
	"context"
	"testing"
)

type fakeAIPromptService struct{}

func (fakeAIPromptService) ExecutePrompt(ctx context.Context, prompt string) (string, error) {
	return "", nil
}

func (fakeAIPromptService) ExecutePromptWithMessages(ctx context.Context, systemPrompt string, userPrompt string) (string, error) {
	return "", nil
}

func (fakeAIPromptService) ExecutePromptWithMessagesStream(ctx context.Context, systemPrompt string, userPrompt string) (string, error) {
	return "", nil
}

func (fakeAIPromptService) ExecutePromptWithTemplate(ctx context.Context, promptName string, data map[string]interface{}) (string, error) {
	return "", nil
}

func TestPromptExecutorRejectsUnknownPrompt(t *testing.T) {
	service := NewPromptExecutorService(fakeAIPromptService{})

	_, err := service.ExecutePrompt(context.Background(), "does_not_exist", map[string]interface{}{
		"incomingMessage": map[string]interface{}{"type": "chat", "body": "hello"},
	})
	if err == nil {
		t.Fatal("ExecutePrompt error = nil, want error for unknown prompt")
	}
}
