package middleware

import "strings"

// IsCredentialPath reports whether a request path carries credentials in its body (sign-in,
// registration, codes, password changes, Google tokens). Such bodies are not even
// buffered for the content-free summaries other routes get.
func IsCredentialPath(path string) bool {
	p := strings.ToLower(path)
	return strings.Contains(p, "/auth/") ||
		strings.HasSuffix(p, "/login") ||
		strings.HasSuffix(p, "/register") ||
		strings.Contains(p, "password")
}
