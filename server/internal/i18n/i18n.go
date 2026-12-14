package i18n

import (
    "fmt"
    "strings"
    "sync"
)

type Manager struct {
    mu           sync.RWMutex
    translations map[string]map[string]string
    fallback     string
}

// NewManager creates an in-memory translation manager.
func NewManager(fallback string) *Manager {
    return &Manager{
        translations: make(map[string]map[string]string),
        fallback:     fallback,
    }
}

// LoadLocale registers translations for a locale.
func (m *Manager) LoadLocale(locale string, data map[string]string) {
    m.mu.Lock()
    defer m.mu.Unlock()
    normalized := normalize(locale)
    m.translations[normalized] = data
}

// T returns the translated string for the key with optional replacements.
func (m *Manager) T(locale, key string, replacements map[string]string) string {
    m.mu.RLock()
    defer m.mu.RUnlock()

    normalized := normalize(locale)
    if normalized == "" {
        normalized = m.fallback
    }

    candidates := []string{normalized}
    // e.g. zh-CN -> zh
    if parts := strings.Split(normalized, "-"); len(parts) > 1 {
        candidates = append(candidates, parts[0])
    }
    candidates = append(candidates, m.fallback)

    for _, loc := range candidates {
        if data, ok := m.translations[loc]; ok {
            if value, found := data[key]; found {
                return applyReplacements(value, replacements)
            }
        }
    }

    return fmt.Sprintf("missing.translation.%s", key)
}

func applyReplacements(input string, replacements map[string]string) string {
    if len(replacements) == 0 {
        return input
    }
    result := input
    for placeholder, value := range replacements {
        result = strings.ReplaceAll(result, fmt.Sprintf("{%s}", placeholder), value)
    }
    return result
}

func normalize(locale string) string {
    return strings.ToLower(strings.TrimSpace(locale))
}

