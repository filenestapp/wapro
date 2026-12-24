package i18n

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Every key that a handler translates must have a text in each language: a missing one reaches the
// screen as "missing.translation…".
func TestHandlerKeysHaveTexts(t *testing.T) {
	calls := regexp.MustCompile(`\bt\(c, "([^"]+)"\)|errors\.New\("(error\.user\.[^"]+)"\)`)
	keys := map[string]string{}
	err := filepath.WalkDir("../api/handlers", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		source, err := os.ReadFile(path)
		for _, match := range calls.FindAllStringSubmatch(string(source), -1) {
			keys[match[1]+match[2]] = path
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(keys) < 50 {
		t.Fatalf("found only %d keys, the pattern no longer fits the handlers", len(keys))
	}

	locales := DefaultLocales()
	for locale, texts := range locales {
		for key, path := range keys {
			if texts[key] == "" {
				t.Errorf("%s: no text for %q, used in %s", locale, key, path)
			}
		}
		for other, otherTexts := range locales {
			for key := range otherTexts {
				if texts[key] == "" {
					t.Errorf("%s: no text for %q, which %s has", locale, key, other)
				}
			}
		}
	}
}
