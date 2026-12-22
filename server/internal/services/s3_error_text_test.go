package services

import (
	"errors"
	"fmt"
	"testing"
)

type s3Failure struct {
	code   string
	status int
}

func (e s3Failure) Error() string       { return "private-key was rejected" }
func (e s3Failure) ErrorCode() string   { return e.code }
func (e s3Failure) HTTPStatusCode() int { return e.status }

func TestS3ErrorText(t *testing.T) {
	for want, err := range map[string]error{
		"HTTP 403, AccessDenied":                  fmt.Errorf("delete: %w", s3Failure{"AccessDenied", 403}),
		"HTTP 500, unclassified error (24 bytes)": s3Failure{"PrivateKeyName", 500},
		"unclassified error (11 bytes)":           errors.New("private-key"),
	} {
		if got := s3ErrorText(err); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}
