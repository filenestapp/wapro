package services

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/prompts"
)

// PromptExecutorService handles prompt execution with different prompt templates
type PromptExecutorService interface {
	ExecutePrompt(ctx context.Context, promptName string, req map[string]interface{}) (map[string]interface{}, error)
	ListPrompts(ctx context.Context) ([]map[string]interface{}, error)
	GetPrompt(ctx context.Context, promptName string) (map[string]interface{}, error)
}

type PromptExecutorServiceImpl struct {
	promptRegistry  *prompts.PromptRegistry
	aiPromptService AIPromptService
}

func NewPromptExecutorService(aiPromptService AIPromptService) PromptExecutorService {
	registry := prompts.NewPromptRegistryWithDeps(aiPromptService)
	return &PromptExecutorServiceImpl{
		promptRegistry:  registry,
		aiPromptService: aiPromptService,
	}
}

// ExecutePrompt executes a prompt by name with provided data
func (s *PromptExecutorServiceImpl) ExecutePrompt(ctx context.Context, promptName string, data map[string]interface{}) (map[string]interface{}, error) {
	startedAt := time.Now()
	fields := map[string]interface{}{
		"promptName": promptName,
		"dataKeys":   mapKeysForLog(data),
	}
	logger.WithContext(ctx).Info("Prompt execution started", fields)
	defer func() {
		logger.WithContext(ctx).Info("Prompt execution finished", mergeLogFields(fields, map[string]interface{}{
			"durationMs": time.Since(startedAt).Milliseconds(),
		}))
	}()

	stepStartedAt := time.Now()
	prompt, exists := s.promptRegistry.Get(promptName)
	if !exists {
		logger.WithContext(ctx).Error("Prompt registry lookup failed", mergeLogFields(fields, map[string]interface{}{
			"durationMs": time.Since(stepStartedAt).Milliseconds(),
		}))
		return nil, fmt.Errorf("prompt not found: %s", promptName)
	}
	logger.WithContext(ctx).Info("Prompt registry lookup completed", mergeLogFields(fields, map[string]interface{}{
		"durationMs": time.Since(stepStartedAt).Milliseconds(),
	}))

	stepStartedAt = time.Now()
	if err := prompt.Validate(data); err != nil {
		logger.WithContext(ctx).Error("Prompt input validation failed", mergeLogFields(fields, map[string]interface{}{
			"durationMs": time.Since(stepStartedAt).Milliseconds(),
			"error":      err.Error(),
		}))
		return nil, fmt.Errorf("input validation failed: %w", err)
	}
	logger.WithContext(ctx).Info("Prompt input validation completed", mergeLogFields(fields, map[string]interface{}{
		"durationMs": time.Since(stepStartedAt).Milliseconds(),
	}))

	stepStartedAt = time.Now()
	systemPrompt, userPrompt, err := prompt.ExecuteWithMessages(data)
	if err != nil {
		logger.WithContext(ctx).Error("Prompt message build failed", mergeLogFields(fields, map[string]interface{}{
			"durationMs": time.Since(stepStartedAt).Milliseconds(),
			"error":      err.Error(),
		}))
		if prompts.IsNoPromptTextError(err) {
			return nil, fmt.Errorf("no_data: No accident or driver data found in text")
		}
		return nil, fmt.Errorf("prompt execution failed: %w", err)
	}
	logger.WithContext(ctx).Info("Prompt messages built", mergeLogFields(fields, map[string]interface{}{
		"durationMs":         time.Since(stepStartedAt).Milliseconds(),
		"systemPromptLength": len(systemPrompt),
		"userPromptLength":   len(userPrompt),
		"userPromptPreview":  truncateForLog(userPrompt, 500),
	}))

	stepStartedAt = time.Now()
	logger.WithContext(ctx).Info("Calling AI for prompt execution", mergeLogFields(fields, map[string]interface{}{
		"systemPromptLength": len(systemPrompt),
		"userPromptLength":   len(userPrompt),
		"userPromptPreview":  truncateForLog(userPrompt, 500),
	}))
	result, err := s.aiPromptService.ExecutePromptWithMessagesStream(ctx, systemPrompt, userPrompt)
	if err != nil {
		logger.WithContext(ctx).Error("AI execution failed for prompt", mergeLogFields(fields, map[string]interface{}{
			"durationMs": time.Since(stepStartedAt).Milliseconds(),
			"error":      err.Error(),
		}))
		return nil, fmt.Errorf("AI execution failed: %w", err)
	}
	logger.WithContext(ctx).Info("AI prompt execution completed", mergeLogFields(fields, map[string]interface{}{
		"durationMs":        time.Since(stepStartedAt).Milliseconds(),
		"aiResponseLength":  len(result),
		"aiResponsePreview": truncateForLog(result, 500),
	}))

	stepStartedAt = time.Now()
	var aiResponse map[string]interface{}
	if err := json.Unmarshal([]byte(result), &aiResponse); err != nil {
		logger.WithContext(ctx).Warn("Prompt AI response is not JSON", mergeLogFields(fields, map[string]interface{}{
			"durationMs":        time.Since(stepStartedAt).Milliseconds(),
			"error":             err.Error(),
			"aiResponseLength":  len(result),
			"aiResponsePreview": truncateForLog(result, 500),
		}))
		return map[string]interface{}{
			"type": "text",
			"data": result,
		}, nil
	}
	logger.WithContext(ctx).Info("Prompt AI response parsed", mergeLogFields(fields, map[string]interface{}{
		"durationMs": time.Since(stepStartedAt).Milliseconds(),
	}))

	// Check for structured response with status field (prompts that return {status, data})
	status, hasStatus := aiResponse["status"].(string)
	if hasStatus {
		// Handle no_data status
		if status == "no_data" {
			message, _ := aiResponse["message"].(string)
			if message == "" {
				message = "No data found"
			}
			return nil, fmt.Errorf("no_data: %s", message)
		}

		// Handle success status - extract data field
		if status == "success" {
			resultData, hasData := aiResponse["data"].(map[string]interface{})
			if hasData {
				logger.WithContext(ctx).Info("Prompt post-processing started", mergeLogFields(fields, map[string]interface{}{
					"beforeData": marshalMapForLog(resultData),
				}))

				// Post-process if the prompt implements PostProcessor
				result := resultData
				if pp, ok := prompt.(prompts.RequestPostProcessor); ok {
					enriched, err := pp.PostProcessWithRequest(ctx, resultData, data)
					if err != nil {
						logger.WithContext(ctx).Info("Prompt post-processing failed, returning original data", mergeLogFields(fields, map[string]interface{}{
							"afterData": marshalMapForLog(result),
							"error":     err.Error(),
							"postMode":  "RequestPostProcessor",
						}))
						return resultData, nil
					}
					result = enriched
				} else if pp, ok := prompt.(prompts.PostProcessor); ok {
					enriched, err := pp.PostProcess(ctx, resultData)
					if err != nil {
						// Post-processing failed — return original data
						logger.WithContext(ctx).Info("Prompt post-processing failed, returning original data", mergeLogFields(fields, map[string]interface{}{
							"afterData": marshalMapForLog(result),
							"error":     err.Error(),
							"postMode":  "PostProcessor",
						}))
						return resultData, nil
					}
					result = enriched
				}

				logger.WithContext(ctx).Info("Prompt post-processing completed", mergeLogFields(fields, map[string]interface{}{
					"afterData": marshalMapForLog(result),
				}))
				return result, nil
			}
		}

		// Unexpected status - return whole response
		return aiResponse, nil
	}

	// For prompts without status field, try post-processing the whole response
	logger.Debug("[PromptExecutor] No status field, checking PostProcessor", map[string]interface{}{"prompt": promptName})
	if pp, ok := prompt.(prompts.PostProcessor); ok {
		logger.Debug("[PromptExecutor] Calling PostProcess", map[string]interface{}{"prompt": promptName})
		enriched, err := pp.PostProcess(ctx, aiResponse)
		if err != nil {
			logger.Error("[PromptExecutor] PostProcess failed", map[string]interface{}{"prompt": promptName, "error": err.Error()})
			return aiResponse, nil
		}
		logger.Info("[PromptExecutor] PostProcess succeeded", map[string]interface{}{"prompt": promptName})
		return enriched, nil
	}

	return aiResponse, nil
}

// ListPrompts returns all available prompts
func (s *PromptExecutorServiceImpl) ListPrompts(ctx context.Context) ([]map[string]interface{}, error) {
	availablePrompts := s.promptRegistry.List()

	result := make([]map[string]interface{}, len(availablePrompts))
	for i, prompt := range availablePrompts {
		result[i] = map[string]interface{}{
			"name":        prompt.Name(),
			"description": prompt.Description(),
		}
	}

	return result, nil
}

// GetPrompt returns details of a specific prompt
func (s *PromptExecutorServiceImpl) GetPrompt(ctx context.Context, promptName string) (map[string]interface{}, error) {
	prompt, exists := s.promptRegistry.Get(promptName)
	if !exists {
		return nil, fmt.Errorf("prompt not found: %s", promptName)
	}

	return map[string]interface{}{
		"name":        prompt.Name(),
		"description": prompt.Description(),
		"template":    prompt.Template(),
	}, nil
}

func mergeLogFields(base map[string]interface{}, extra map[string]interface{}) map[string]interface{} {
	fields := make(map[string]interface{}, len(base)+len(extra))
	for key, value := range base {
		fields[key] = value
	}
	for key, value := range extra {
		fields[key] = value
	}
	return fields
}

func mapKeysForLog(values map[string]interface{}) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func truncateForLog(value string, maxLength int) string {
	value = strings.TrimSpace(value)
	if maxLength <= 0 || len(value) <= maxLength {
		return value
	}
	return value[:maxLength] + "..."
}

func marshalMapForLog(values map[string]interface{}) string {
	if len(values) == 0 {
		return "{}"
	}
	raw, err := json.Marshal(values)
	if err != nil {
		return fmt.Sprintf("<unmarshalable map: %v>", err)
	}
	return truncateForLog(string(raw), 2000)
}
