package extension

import (
	"strings"
	"testing"
)

func TestSanitizeLogBodyRedactsDataURIFile(t *testing.T) {
	dataURI := "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD" + strings.Repeat("A", 2000)
	raw := []byte(`{"incomingMessage":{"body":"` + dataURI + `"},"chatId":"c1"}`)

	got := sanitizeLogBody(raw)

	if strings.Contains(got, "base64,/9j") {
		t.Fatalf("sanitizeLogBody() still contains base64 file data: %s", got)
	}
	if !strings.Contains(got, "[base64 file omitted]") {
		t.Fatalf("sanitizeLogBody() missing placeholder: %s", got)
	}
	if !strings.Contains(got, "c1") {
		t.Fatalf("sanitizeLogBody() dropped non-file fields: %s", got)
	}
}

func TestSanitizeLogBodyRedactsPlainBase64InNestedStructure(t *testing.T) {
	longBase64 := strings.Repeat("Y3VzdG9tX2J1c2luZXNz", 60) // >512 chars, pure base64
	raw := []byte(`{"items":[{"name":"a","file":"` + longBase64 + `"}],"ok":true}`)

	got := sanitizeLogBody(raw)

	if strings.Contains(got, longBase64) {
		t.Fatalf("sanitizeLogBody() still contains base64 content: %s", got)
	}
	if !strings.Contains(got, "[base64 file omitted]") {
		t.Fatalf("sanitizeLogBody() missing placeholder: %s", got)
	}
}

func TestSanitizeLogBodyKeepsNormalText(t *testing.T) {
	raw := []byte(`{"chatId":"c1","text":"This is a normal short message about oil change"}`)
	got := sanitizeLogBody(raw)

	if !strings.Contains(got, "This is a normal short message") {
		t.Fatalf("sanitizeLogBody() altered normal text: %s", got)
	}
}

func TestSanitizeLogBodyKeepsShortBase64LikeString(t *testing.T) {
	// 短于阈值（512）的 base64 形字符串不属于文件内容，不应脱敏
	short := "YWJjZGVmZ2hpamtsbW5vcA=="
	raw := []byte(`{"token":"` + short + `"}`)
	got := sanitizeLogBody(raw)

	if !strings.Contains(got, short) {
		t.Fatalf("sanitizeLogBody() redacted short base64-like string: %s", got)
	}
}

func TestSanitizeLogBodyNonJSONReturnsRaw(t *testing.T) {
	raw := []byte(`not-json`)
	got := sanitizeLogBody(raw)

	if got != "not-json" {
		t.Fatalf("sanitizeLogBody() = %q, want raw input", got)
	}
}
