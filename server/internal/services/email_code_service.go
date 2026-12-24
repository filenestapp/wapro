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
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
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

	// Messages one server process handles at the same time. Nothing waits in a queue, so a code is
	// never sent after the resend cooldown has allowed a newer one.
	publicEmailLimit  = 30 // for registration and for password reset, each
	accountEmailLimit = 10
	// Storing and sending together must fit into the 30 seconds main allows for a shutdown.
	emailStoreTimeout = 8 * time.Second
	emailSendTimeout  = 20 * time.Second
)

// EmailCodeService issues and verifies one-time email codes.
type EmailCodeService struct {
	repo           repositories.AuthIdentityRepository
	mailer         Mailer
	secret         []byte
	now            func() time.Time
	dispatch       func(func())
	ttl            time.Duration
	cooldown       time.Duration
	maxAttempts    int
	recoveryOrigin string
	// Places by purpose, so a burst of registrations leaves password reset, and public requests
	// leave signed-in and recovery messages, untouched.
	lanes      map[string]chan struct{}
	publicHold time.Duration
	mu         sync.Mutex // guards closed and additions to messages
	closed     bool
	messages   sync.WaitGroup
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
		lanes: map[string]chan struct{}{
			models.EmailCodePurposeRegister:      make(chan struct{}, publicEmailLimit),
			models.EmailCodePurposeResetPassword: make(chan struct{}, publicEmailLimit),
			models.EmailCodePurposeVerifyEmail:   make(chan struct{}, accountEmailLimit),
			invitationLane:                       make(chan struct{}, accountEmailLimit),
		},
		publicHold: emailSendTimeout,
	}
}

// admit takes a place in lane for one message, or reports that the lane is full or closed.
func (s *EmailCodeService) admit(lane chan struct{}) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return false
	}
	select {
	case lane <- struct{}{}:
		s.messages.Add(1)
		return true
	default:
		return false
	}
}

// Drain stops accepting messages and waits until the accepted ones are finished or ctx ends.
// It reports whether all of them finished.
func (s *EmailCodeService) Drain(ctx context.Context) bool {
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
	done := make(chan struct{})
	go func() {
		s.messages.Wait()
		close(done)
	}()
	select {
	case <-done:
		return true
	case <-ctx.Done():
		return false
	}
}

// SetRecoveryPortalOrigin accepts only a configured HTTPS origin, or http://localhost for local
// use. Recovery and invitation links use it. Never derive them from an incoming Host or forwarded
// header.
func (s *EmailCodeService) SetRecoveryPortalOrigin(raw string) {
	s.recoveryOrigin = ""
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "https" && (u.Scheme != "http" || u.Hostname() != "localhost")) || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" || (u.Path != "" && u.Path != "/") {
		return
	}
	s.recoveryOrigin = u.Scheme + "://" + u.Host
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
	return s.issue(ctx, email, email, purpose, locale, shouldDeliver, nil)
}

// Authenticated issuances share a delivery budget by recipient, while
// attempts and redemption remain isolated by workspace, purpose and address.
func (s *EmailCodeService) issueAccount(ctx context.Context, key, address, locale string, scope repositories.AccountCodeScope, proof *repositories.CodeRef) error {
	address = NormalizeEmail(address)
	digest := sha256.Sum256([]byte(address))
	req := repositories.AccountCodeIssue{Scope: scope, OldProof: proof, MailboxKey: hex.EncodeToString(digest[:]), Cooldown: s.cooldown}
	return s.issue(ctx, key, address, models.EmailCodePurposeVerifyEmail, locale, nil, &req)
}

func (s *EmailCodeService) issue(ctx context.Context, email, address, purpose, locale string, shouldDeliver func(context.Context) (bool, error), account *repositories.AccountCodeIssue) error {
	if !storablePurpose(purpose) {
		return ErrInvalidPurpose
	}
	lane := s.lanes[purpose]
	// Before storing anything, so a refusal does not replace a working code.
	if !s.admit(lane) {
		log.Printf("email code refused purpose=%s: delivery is busy or stopping", purpose)
		return ErrEmailCodeUnavailable
	}
	dispatched := false
	defer func() {
		if !dispatched {
			<-lane
			s.messages.Done()
		}
	}()
	code, err := generateSixDigitCode()
	if err != nil {
		return err
	}
	issuanceBytes := make([]byte, 16)
	if _, err := rand.Read(issuanceBytes); err != nil {
		return err
	}
	now := s.now()
	var retryAt time.Time
	ctx, cancel := context.WithTimeout(ctx, emailStoreTimeout)
	defer cancel()
	hash, nonce := s.hash(email, purpose, code), hex.EncodeToString(issuanceBytes)
	var recoveryToken string
	if account == nil {
		retryAt, err = s.repo.IssueCode(ctx, email, purpose, hash, nonce, now, now.Add(s.ttl), s.cooldown)
	} else {
		if account.Scope.Change != nil {
			if _, logsMail := s.mailer.(*LogMailer); logsMail {
				return ErrEmailCodeUnavailable
			}
		}
		if account.Scope.Change != nil && account.Scope.Change.Recovery {
			if s.recoveryOrigin == "" {
				return ErrEmailCodeUnavailable
			}
			token := make([]byte, 32)
			if _, err := rand.Read(token); err != nil {
				return err
			}
			recoveryToken = hex.EncodeToString(token)
			account.RecoveryDigest = recoveryDigest(recoveryToken)
		}
		account.Code = models.EmailVerificationCode{Email: email, Purpose: purpose, CodeHash: hash, Issuance: nonce, ExpiresAt: now.Add(s.ttl), LastSentAt: now}
		retryAt, err = s.repo.IssueAccountCode(ctx, *account)
	}
	if errors.Is(err, repositories.ErrCodeCooldown) {
		wait := retryAt.Sub(s.now())
		if wait < time.Second {
			wait = time.Second
		}
		return &ResendCooldownError{RetryAfter: wait}
	}
	if err != nil {
		return err
	}
	msg := buildCodeEmail(address, purpose, code, locale, s.ttl)
	if account != nil && account.Scope.Change != nil {
		target := account.Scope.Change.NewEmail
		if strings.HasPrefix(strings.ToLower(locale), "zh") {
			msg.Subject = "WAPro 账户邮箱变更"
			msg.Text = fmt.Sprintf("此验证码用于将 WAPro 账户邮箱更改为 %s。仅在你本人申请变更的管理后台输入，请勿向他人透露。\n\n%s", target, msg.Text)
		} else {
			msg.Subject = "WAPro account email change"
			msg.Text = fmt.Sprintf("This code authorizes changing the WAPro account email to %s. Only enter it in the Admin Portal for a change you requested. Do not share this code.\n\n%s", target, msg.Text)
		}
	}
	if recoveryToken != "" {
		link := s.recoveryOrigin + "/recover-account#" + recoveryToken
		if strings.HasPrefix(strings.ToLower(locale), "zh") {
			msg.Text = fmt.Sprintf("你申请恢复工作区 %d 的账户。请亲自打开以下链接，核对工作区并输入本邮件中的验证码。请勿将链接或验证码发给客服或其他人。\n%s\n\n%s", account.Scope.TenantID, link, msg.Text)
		} else {
			msg.Text = fmt.Sprintf("You requested account recovery for workspace %d. Open this link yourself and enter the code below. Never share the link or code with support or anyone else.\n%s\n\n%s", account.Scope.TenantID, link, msg.Text)
		}
	}
	dispatched = true
	if account == nil {
		// Every public message keeps its place for the longest time a delivery can take. The free
		// places then do not tell whether an address has an account.
		time.AfterFunc(s.publicHold, func() { <-lane })
	}
	s.dispatch(func() {
		defer s.messages.Done()
		if account != nil {
			defer func() { <-lane }()
		}
		sendCtx, cancel := context.WithTimeout(context.Background(), emailSendTimeout)
		defer cancel()
		if shouldDeliver != nil {
			deliver, err := shouldDeliver(sendCtx)
			if err != nil {
				log.Printf("email code eligibility check failed purpose=%s: %s", purpose, logger.SafeErrorText(err))
				return
			}
			if !deliver {
				return
			}
		}
		if err := s.mailer.Send(sendCtx, msg); err != nil {
			log.Printf("email code delivery failed purpose=%s", purpose)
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
			return repositories.CodeRef{}, mailboxCodeError(err)
		}
		if !recorded {
			// Replaced, consumed or exhausted since we read it.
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

// Consume marks a checked issuance used, distinguishing expiry from replacement or use.
func (s *EmailCodeService) Consume(ctx context.Context, ref repositories.CodeRef) error {
	consumed, err := s.repo.ConsumeCode(ctx, ref)
	if err != nil {
		return mailboxCodeError(err)
	}
	if !consumed {
		// Replaced, consumed or exhausted by a concurrent request since we read it.
		return ErrInvalidCode
	}
	return nil
}

func mailboxCodeError(err error) error {
	if errors.Is(err, repositories.ErrCodeExpired) {
		return ErrCodeExpired
	}
	return err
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
