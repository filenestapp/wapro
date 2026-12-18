package services

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"math/big"
	"strings"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrInvalidCode     = errors.New("invalid verification code")
	ErrCodeExpired     = errors.New("verification code expired")
	ErrTooManyAttempts = errors.New("too many verification attempts")
	ErrInvalidPurpose  = errors.New("invalid verification code purpose")
)

// ResendCooldownError reports when a new code may be requested.
type ResendCooldownError struct {
	RetryAfter time.Duration
}

func (e *ResendCooldownError) Error() string {
	return fmt.Sprintf("verification code was sent recently; retry in %ds", int(e.RetryAfter.Seconds()))
}

const (
	emailCodeTTL         = 10 * time.Minute
	emailCodeCooldown    = 60 * time.Second
	emailCodeMaxAttempts = 5
)

// EmailCodeService issues and verifies one-time email codes.
type EmailCodeService struct {
	repo        repositories.AuthIdentityRepository
	mailer      Mailer
	secret      []byte
	now         func() time.Time
	dispatch    func(func())
	ttl         time.Duration
	cooldown    time.Duration
	maxAttempts int
}

// NewEmailCodeService creates the service. secret keys the code hash.
func NewEmailCodeService(repo repositories.AuthIdentityRepository, mailer Mailer, secret string) *EmailCodeService {
	return &EmailCodeService{
		repo:        repo,
		mailer:      mailer,
		secret:      []byte(secret),
		now:         func() time.Time { return time.Now().UTC() },
		dispatch:    func(fn func()) { go fn() },
		ttl:         emailCodeTTL,
		cooldown:    emailCodeCooldown,
		maxAttempts: emailCodeMaxAttempts,
	}
}

// NormalizeEmail lower-cases and trims an email address.
func NormalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// validPurpose is the set of purposes the public send-code endpoint accepts.
func validPurpose(purpose string) bool {
	return purpose == models.EmailCodePurposeRegister || purpose == models.EmailCodePurposeResetPassword
}

// storablePurpose is every purpose a code can be issued and checked for.
func storablePurpose(purpose string) bool {
	return validPurpose(purpose) || purpose == models.EmailCodePurposeVerifyEmail
}

func (s *EmailCodeService) hash(email, purpose, code string) string {
	mac := hmac.New(sha256.New, s.secret)
	mac.Write([]byte(purpose + "\x00" + email + "\x00" + code))
	return hex.EncodeToString(mac.Sum(nil))
}

func generateSixDigitCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// Issue stores a fresh code for email+purpose, honouring the resend cooldown, then decides in the
// background (via shouldDeliver) whether to email it. The caller's response therefore does not
// depend on whether an account exists, in content or in timing.
func (s *EmailCodeService) Issue(ctx context.Context, email, purpose, locale string, shouldDeliver func(context.Context) (bool, error)) error {
	email = NormalizeEmail(email)
	return s.issue(ctx, email, email, purpose, locale, shouldDeliver)
}

// IssueKeyed stores a code under key (instead of the address) and emails it to address. The key
// scopes the code's cooldown, attempts and redemption: a verify_email code belongs to one
// account, not to every account that uses the mailbox.
func (s *EmailCodeService) IssueKeyed(ctx context.Context, key, address, purpose, locale string) error {
	return s.issue(ctx, NormalizeEmail(key), NormalizeEmail(address), purpose, locale, nil)
}

func (s *EmailCodeService) issue(ctx context.Context, email, address, purpose, locale string, shouldDeliver func(context.Context) (bool, error)) error {
	if !storablePurpose(purpose) {
		return ErrInvalidPurpose
	}
	code, err := generateSixDigitCode()
	if err != nil {
		return err
	}
	issuanceBytes := make([]byte, 16)
	if _, err := rand.Read(issuanceBytes); err != nil {
		return err
	}
	now := s.now()
	retryAt, err := s.repo.IssueCode(ctx, email, purpose, s.hash(email, purpose, code), hex.EncodeToString(issuanceBytes), now, now.Add(s.ttl), s.cooldown)
	if errors.Is(err, repositories.ErrCodeCooldown) {
		wait := retryAt.Sub(now)
		if wait < time.Second {
			wait = time.Second
		}
		return &ResendCooldownError{RetryAfter: wait}
	}
	if err != nil {
		return err
	}
	msg := buildCodeEmail(address, purpose, code, locale, s.ttl)
	s.dispatch(func() {
		sendCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if shouldDeliver != nil {
			deliver, err := shouldDeliver(sendCtx)
			if err != nil {
				log.Printf("email code eligibility check failed purpose=%s: %v", purpose, err)
				return
			}
			if !deliver {
				return
			}
		}
		if err := s.mailer.Send(sendCtx, msg); err != nil {
			log.Printf("email code delivery failed purpose=%s: %v", purpose, err)
		}
	})
	return nil
}

// Check validates a code without consuming it and returns a reference to the issuance. A wrong
// code counts as a failed attempt against that issuance.
func (s *EmailCodeService) Check(ctx context.Context, email, purpose, code string) (repositories.CodeRef, error) {
	email = NormalizeEmail(email)
	code = strings.TrimSpace(code)
	if !storablePurpose(purpose) {
		return repositories.CodeRef{}, ErrInvalidPurpose
	}
	if len(code) != 6 {
		return repositories.CodeRef{}, ErrInvalidCode
	}
	row, err := s.repo.FindCode(ctx, email, purpose)
	if err != nil {
		return repositories.CodeRef{}, err
	}
	if row == nil || row.ConsumedAt != nil {
		return repositories.CodeRef{}, ErrInvalidCode
	}
	if row.Attempts >= s.maxAttempts {
		return repositories.CodeRef{}, ErrTooManyAttempts
	}
	if !s.now().Before(row.ExpiresAt) {
		return repositories.CodeRef{}, ErrCodeExpired
	}
	ref := repositories.CodeRef{ID: row.ID, Issuance: row.Issuance, MaxAttempts: s.maxAttempts}
	if !hmac.Equal([]byte(row.CodeHash), []byte(s.hash(email, purpose, code))) {
		recorded, err := s.repo.RecordFailedAttempt(ctx, ref)
		if err != nil {
			return repositories.CodeRef{}, err
		}
		if !recorded {
			// Replaced, consumed, expired or locked since we read it.
			return repositories.CodeRef{}, ErrInvalidCode
		}
		return repositories.CodeRef{}, ErrInvalidCode
	}
	return ref, nil
}

// Verify checks a code and consumes it on success.
func (s *EmailCodeService) Verify(ctx context.Context, email, purpose, code string) error {
	ref, err := s.Check(ctx, email, purpose, code)
	if err != nil {
		return err
	}
	return s.Consume(ctx, ref)
}

// Consume marks a checked issuance used. It fails with ErrInvalidCode if the issuance was
// replaced, consumed, expired or locked since Check.
func (s *EmailCodeService) Consume(ctx context.Context, ref repositories.CodeRef) error {
	consumed, err := s.repo.ConsumeCode(ctx, ref)
	if err != nil {
		return err
	}
	if !consumed {
		// Replaced, consumed, expired or locked by a concurrent request since we read it.
		return ErrInvalidCode
	}
	return nil
}

func buildCodeEmail(email, purpose, code, locale string, ttl time.Duration) MailMessage {
	minutes := int(ttl.Minutes())
	var subject, intro string
	if strings.HasPrefix(strings.ToLower(locale), "zh") {
		if purpose == models.EmailCodePurposeResetPassword {
			subject = "WAPro 重置密码验证码"
			intro = "你正在重置 WAPro 账号密码。"
		} else if purpose == models.EmailCodePurposeVerifyEmail {
			subject = "WAPro 邮箱验证码"
			intro = "你正在验证 WAPro 账号的邮箱。"
		} else {
			subject = "WAPro 注册验证码"
			intro = "欢迎注册 WAPro。"
		}
		text := fmt.Sprintf("%s\n\n验证码：%s\n\n%d 分钟内有效。如果不是你本人操作，请忽略这封邮件。\n\nWAPro", intro, code, minutes)
		return MailMessage{To: email, Subject: subject, Text: text}
	}
	if purpose == models.EmailCodePurposeResetPassword {
		subject = "Your WAPro password reset code"
		intro = "You asked to reset your WAPro password."
	} else if purpose == models.EmailCodePurposeVerifyEmail {
		subject = "Verify your WAPro email"
		intro = "You asked to verify the email of your WAPro account."
	} else {
		subject = "Your WAPro verification code"
		intro = "Welcome to WAPro."
	}
	text := fmt.Sprintf("%s\n\nYour code: %s\n\nIt expires in %d minutes. If you did not request this, you can ignore this email.\n\nWAPro", intro, code, minutes)
	return MailMessage{To: email, Subject: subject, Text: text}
}
