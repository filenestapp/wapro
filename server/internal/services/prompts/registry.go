package prompts

import (
	"bytes"
	"context"
	"text/template"
)

// Prompt defines the interface for all prompt templates
type Prompt interface {
	Name() string
	Description() string
	Template() string
	Validate(data map[string]interface{}) error
	Execute(data map[string]interface{}) (string, error)
	// BuildPromptData constructs the data map for template execution
	BuildPromptData(requestData map[string]interface{}) (map[string]interface{}, error)
	// ExecuteWithMessages returns system and user messages for ChatCompletion
	ExecuteWithMessages(data map[string]interface{}) (systemPrompt string, userPrompt string, err error)
}

// PostProcessor is an optional interface that prompts can implement to enrich
// AI results with external data after execution.
type PostProcessor interface {
	PostProcess(ctx context.Context, result map[string]interface{}) (map[string]interface{}, error)
}

// RequestPostProcessor is an optional interface for prompts that need the
// original request data while normalizing AI results.
type RequestPostProcessor interface {
	PostProcessWithRequest(ctx context.Context, result map[string]interface{}, request map[string]interface{}) (map[string]interface{}, error)
}

// BasePrompt provides common functionality for all prompts
type BasePrompt struct {
	name        string
	description string
	templateStr string
}

func (p *BasePrompt) Name() string {
	return p.name
}

func (p *BasePrompt) Description() string {
	return p.description
}

func (p *BasePrompt) Template() string {
	return p.templateStr
}

func (p *BasePrompt) Validate(data map[string]interface{}) error {
	// Base validation - can be overridden by specific prompts
	return nil
}

// BuildPromptData constructs the data map for template execution
// Base implementation can be overridden for custom data building logic
func (p *BasePrompt) BuildPromptData(requestData map[string]interface{}) (map[string]interface{}, error) {
	return requestData, nil
}

// ExecuteWithMessages returns system and user messages for ChatCompletion
// Base implementation can be overridden for custom message building logic
func (p *BasePrompt) ExecuteWithMessages(data map[string]interface{}) (systemPrompt string, userPrompt string, err error) {
	// Build prompt data using custom logic
	promptData, err := p.BuildPromptData(data)
	if err != nil {
		return "", "", err
	}

	// Execute template
	renderedPrompt, err := p.Execute(promptData)
	if err != nil {
		return "", "", err
	}

	// Base implementation uses rendered prompt as user prompt
	// Subclasses can override to split into system + user messages
	return "", renderedPrompt, nil
}

// Execute renders the prompt template with provided data
func (p *BasePrompt) Execute(data map[string]interface{}) (string, error) {
	tmpl, err := template.New(p.name).Parse(p.templateStr)
	if err != nil {
		return "", err
	}

	var result bytes.Buffer
	err = tmpl.Execute(&result, data)
	if err != nil {
		return "", err
	}

	return result.String(), nil
}

// SelectOption is used by structured UI fields where submitted value differs
// from the human-readable label.
type SelectOption struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

// PromptRegistry manages all available prompts
type PromptRegistry struct {
	prompts map[string]Prompt
}

// AIPromptService 定义 AI 服务接口
type AIPromptService interface {
	ExecutePromptWithMessages(ctx context.Context, systemPrompt, userPrompt string) (string, error)
}

func NewPromptRegistry() *PromptRegistry {
	return NewPromptRegistryWithDeps(nil)
}

// NewPromptRegistryWithDeps creates a registry with optional dependencies.
// Register prompts here with their constructors so the name used for URL lookup is set.
func NewPromptRegistryWithDeps(aiService AIPromptService) *PromptRegistry {
	registry := &PromptRegistry{
		prompts: make(map[string]Prompt),
	}
	_ = aiService
	// registry.Register(NewSentimentAnalyzerPrompt())

	return registry
}

func (r *PromptRegistry) Register(prompt Prompt) {
	r.prompts[prompt.Name()] = prompt
}

func (r *PromptRegistry) Get(name string) (Prompt, bool) {
	prompt, exists := r.prompts[name]
	return prompt, exists
}

func (r *PromptRegistry) List() []Prompt {
	prompts := make([]Prompt, 0, len(r.prompts))
	i := 0
	for _, prompt := range r.prompts {
		prompts[i] = prompt
		i++
	}
	return prompts
}
