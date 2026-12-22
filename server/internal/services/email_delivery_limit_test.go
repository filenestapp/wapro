package services

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"testing/synctest"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type blockedMailer struct{ release chan struct{} }

func (m *blockedMailer) Send(context.Context, MailMessage) error {
	<-m.release
	return nil
}

func deliveryContext(t *testing.T, d time.Duration) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), d)
	t.Cleanup(cancel)
	return ctx
}

// The number of accepted public requests is the same for addresses that get a message, whose
// delivery hangs, and for addresses that get none.
func TestPublicEmailLimitDoesNotDependOnEligibility(t *testing.T) {
	for _, eligible := range []bool{true, false} {
		t.Run(fmt.Sprintf("eligible=%v", eligible), func(t *testing.T) {
			f := newAuthFixture(t, true)
			mail := &blockedMailer{release: make(chan struct{})}
			codes := NewEmailCodeService(f.identity, mail, t.Name())
			codes.publicHold = time.Hour
			ctx := context.Background()
			checked := make(chan struct{}, publicEmailLimit)
			issue := func(email string) error {
				return codes.Issue(ctx, email, models.EmailCodePurposeRegister, "en", func(context.Context) (bool, error) {
					checked <- struct{}{}
					return eligible, nil
				})
			}
			for i := range publicEmailLimit {
				if err := issue(fmt.Sprintf("p%d@wapro.test", i)); err != nil {
					t.Fatalf("message %d: %v", i, err)
				}
			}
			for range publicEmailLimit {
				<-checked
			}
			if !eligible { // every job has ended, yet the places stay taken
				codes.messages.Wait()
			}
			if err := issue("full@wapro.test"); !errors.Is(err, ErrEmailCodeUnavailable) {
				t.Fatalf("full: %v", err)
			}
			if row, err := f.identity.FindCode(ctx, "full@wapro.test", models.EmailCodePurposeRegister); err != nil || row != nil {
				t.Fatalf("a refused request stored a code: %v", err)
			}
			if err := codes.Issue(ctx, "reset@wapro.test", models.EmailCodePurposeResetPassword, "en", nil); err != nil {
				t.Fatalf("registrations blocked a password reset: %v", err)
			}
			if err := codes.issueAccount(ctx, "acct:1:1:own@wapro.test", "own@wapro.test", "en", repositories.AccountCodeScope{TenantID: 1}, nil); err != nil {
				t.Fatalf("registrations blocked a signed-in request: %v", err)
			}

			if codes.Drain(deliveryContext(t, 20*time.Millisecond)) {
				t.Fatal("drain reported success with messages pending")
			}
			close(mail.release)
			if !codes.Drain(deliveryContext(t, 10*time.Second)) {
				t.Fatal("messages did not finish")
			}
			if codes.admit(codes.lanes[models.EmailCodePurposeVerifyEmail]) {
				t.Fatal("accepted a message after drain")
			}
		})
	}
}

func TestPublicEmailPlacesReturnAfterTheHold(t *testing.T) {
	f := newAuthFixture(t, true)
	f.codes.publicHold = time.Millisecond
	ctx := deliveryContext(t, 10*time.Second)
	if err := f.codes.Issue(ctx, "one@wapro.test", models.EmailCodePurposeRegister, "en", nil); err != nil {
		t.Fatal(err)
	}
	for len(f.codes.lanes[models.EmailCodePurposeRegister]) != 0 {
		if ctx.Err() != nil {
			t.Fatal("place was not returned")
		}
		time.Sleep(time.Millisecond)
	}
	// A cooldown returns the place at once.
	f.codes.publicHold = time.Hour
	var cooldown *ResendCooldownError
	for range publicEmailLimit + 1 {
		if err := f.codes.Issue(ctx, "one@wapro.test", models.EmailCodePurposeRegister, "en", nil); !errors.As(err, &cooldown) {
			t.Fatalf("expected the cooldown, got %v", err)
		}
	}
	if len(f.codes.lanes[models.EmailCodePurposeRegister]) != 0 || !f.codes.Drain(ctx) {
		t.Fatal("refused requests kept their places")
	}
}

// blockedCodeRepo never finishes storing a code before its context ends.
type blockedCodeRepo struct{ *memIdentityRepo }

func (blockedCodeRepo) IssueCode(ctx context.Context, _, _, _, _ string, _, _ time.Time, _ time.Duration) (time.Time, error) {
	<-ctx.Done()
	return time.Time{}, ctx.Err()
}

// A request that hangs while storing its code ends early enough for a shutdown.
func TestStoringAnEmailCodeIsLimitedInTime(t *testing.T) {
	if emailStoreTimeout+emailSendTimeout >= 30*time.Second {
		t.Fatal("storing and sending do not fit into the shutdown time")
	}
	synctest.Test(t, func(t *testing.T) {
		f := newAuthFixture(t, true)
		codes := NewEmailCodeService(blockedCodeRepo{f.identity}, f.mailer, t.Name())
		start := time.Now()
		err := codes.Issue(context.Background(), "one@wapro.test", models.EmailCodePurposeRegister, "en", nil)
		if !errors.Is(err, context.DeadlineExceeded) || time.Since(start) != emailStoreTimeout {
			t.Fatalf("after %v: %v", time.Since(start), err)
		}
		if !codes.Drain(context.Background()) || len(f.mailer.sent) != 0 {
			t.Fatal("the failed request left a message behind")
		}
	})
}
