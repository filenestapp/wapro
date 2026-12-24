package services

import "testing"

func TestNormalizeWhatsAppID(t *testing.T) {
	for raw, want := range map[string]string{
		"6580001111":                "6580001111@c.us",
		" +65 8000-1111 ":           "6580001111@c.us",
		"0065 (8000) 1111":          "6580001111@c.us",
		"6580001111@c.us":           "6580001111@c.us",
		"6580001111@S.WhatsApp.net": "6580001111@c.us",
		"6580001111:12@c.us":        "6580001111@c.us",
		"123456789012345678@lid":    "123456789012345678@lid",
	} {
		if got, err := NormalizeWhatsAppID(raw); err != nil || got != want {
			t.Errorf("%q: got %q, %v, want %q", raw, got, err, want)
		}
	}
	for _, raw := range []string{"", "alice", "acct:abc", "080001111", "12345", "1234567890123456", "123@g.us", "@c.us", "x@lid", "6580001111:12"} {
		if got, err := NormalizeWhatsAppID(raw); err == nil {
			t.Errorf("%q was accepted as %q", raw, got)
		}
	}
}
