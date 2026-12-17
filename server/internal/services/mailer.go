package services

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// MailMessage is a single transactional email.
type MailMessage struct {
	To      string
	Subject string
	Text    string
	HTML    string
}

// Mailer delivers transactional emails.
type Mailer interface {
	Send(ctx context.Context, msg MailMessage) error
}

// ResendMailer sends email through the Resend HTTP API.
type ResendMailer struct {
	apiKey  string
	from    string
	replyTo string
	baseURL string
	client  *http.Client
}

// NewResendMailer builds a Resend mailer. baseURL defaults to https://api.resend.com.
func NewResendMailer(apiKey, from, replyTo, baseURL string) *ResendMailer {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = "https://api.resend.com"
	}
	return &ResendMailer{
		apiKey:  apiKey,
		from:    from,
		replyTo: replyTo,
		baseURL: strings.TrimRight(baseURL, "/"),
		// Never follow redirects: a redirected request would replay the recipient and code.
		client: &http.Client{
			Timeout: 15 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
}

func (m *ResendMailer) Send(ctx context.Context, msg MailMessage) error {
	payload := map[string]interface{}{
		"from":    m.from,
		"to":      []string{msg.To},
		"subject": msg.Subject,
		"text":    msg.Text,
	}
	if msg.HTML != "" {
		payload["html"] = msg.HTML
	}
	if m.replyTo != "" {
		payload["reply_to"] = m.replyTo
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	endpoint, err := url.JoinPath(m.baseURL, "emails")
	if err != nil {
		return fmt.Errorf("resend: invalid base url")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+m.apiKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := m.client.Do(req)
	if err != nil {
		return fmt.Errorf("resend: %w", err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	if resp.StatusCode >= 300 {
		// The provider body can echo request content (recipient, code); log only the status.
		return fmt.Errorf("resend: status %d", resp.StatusCode)
	}
	return nil
}

// LogMailer records emails in the server log instead of sending them. It is only wired when
// MAIL_LOG_ONLY=true outside production. The body (which contains the code) is logged only when
// revealBody is true.
type LogMailer struct {
	revealBody bool
}

// NewLogMailer creates a log-only mailer.
func NewLogMailer(revealBody bool) *LogMailer {
	return &LogMailer{revealBody: revealBody}
}

func (m *LogMailer) Send(ctx context.Context, msg MailMessage) error {
	if m.revealBody {
		log.Printf("[mail:log-only] to=%s subject=%q body=%q", msg.To, msg.Subject, msg.Text)
		return nil
	}
	log.Printf("[mail:log-only] to=%s subject=%q (body hidden; set RESEND_API_KEY to deliver)", msg.To, msg.Subject)
	return nil
}
