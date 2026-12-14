package config

import "testing"

func TestNormalizeOpenAIConfigSwapsReversedAPIKeyAndBaseURL(t *testing.T) {
	apiKey, baseURL := normalizeOpenAIConfig("http://localhost:18181/v1", "agk_xxx")

	if apiKey != "agk_xxx" {
		t.Fatalf("apiKey = %q, want agk_xxx", apiKey)
	}
	if baseURL != "http://localhost:18181/v1" {
		t.Fatalf("baseURL = %q, want http://localhost:18181/v1", baseURL)
	}
}

func TestNormalizeOpenAIConfigKeepsCorrectConfig(t *testing.T) {
	apiKey, baseURL := normalizeOpenAIConfig("agk_xxx", "http://localhost:18181/v1")

	if apiKey != "agk_xxx" {
		t.Fatalf("apiKey = %q, want agk_xxx", apiKey)
	}
	if baseURL != "http://localhost:18181/v1" {
		t.Fatalf("baseURL = %q, want http://localhost:18181/v1", baseURL)
	}
}
