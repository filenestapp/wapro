package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"testing"

	"github.com/openai/openai-go"
)

func TestAIErrorMessage(t *testing.T) {
	for want, errs := range map[string][]error{
		"AI request timed out":             {context.DeadlineExceeded, &url.Error{Op: "Post", URL: "https://private", Err: context.DeadlineExceeded}},
		"AI service rate limit reached":    {&openai.Error{StatusCode: 429}},
		"AI service authentication failed": {&openai.Error{StatusCode: 401}, &openai.Error{StatusCode: 403}},
		"AI service server error":          {&openai.Error{StatusCode: 503}},
		"AI service network error":         {&url.Error{Op: "Post", URL: "https://private", Err: errors.New("refused")}, io.ErrUnexpectedEOF},
		"AI analysis failed":               {errors.New("private"), &openai.Error{StatusCode: 400}, context.Canceled, nil},
	} {
		for _, err := range errs {
			if err != nil {
				err = fmt.Errorf("streaming error: %w", err)
			}
			if got := AIErrorMessage(err); got != want {
				t.Errorf("got %q, want %q", got, want)
			}
		}
	}
}
