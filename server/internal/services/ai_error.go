package services

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"

	"github.com/openai/openai-go"
)

// AIErrorMessage returns a fixed text for a failed AI request. The provider's own text can hold its
// address, the API key it rejects or customer content, so it never leaves the server.
// Extensions choose their localized message by words in these texts: "timed out", "network",
// "rate limit", "authentication" and "server error".
func AIErrorMessage(err error) string {
	var (
		apiErr *openai.Error
		netErr net.Error
	)
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &netErr) && netErr.Timeout():
		return "AI request timed out"
	case errors.As(err, &apiErr):
		switch {
		case apiErr.StatusCode == http.StatusTooManyRequests:
			return "AI service rate limit reached"
		case apiErr.StatusCode == http.StatusUnauthorized, apiErr.StatusCode == http.StatusForbidden:
			return "AI service authentication failed"
		case apiErr.StatusCode >= 500:
			return "AI service server error"
		}
	case errors.As(err, &netErr), errors.Is(err, io.ErrUnexpectedEOF):
		return "AI service network error"
	}
	return "AI analysis failed"
}
