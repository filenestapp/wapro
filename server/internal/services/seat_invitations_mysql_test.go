package services

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type invitePlan struct {
	BillingService
	code  string
	seats int
	err   error
}

func (p *invitePlan) GetSubscriptionSnapshot(_ context.Context, tenantID uint) (*SubscriptionSnapshot, error) {
	if p.err != nil {
		return nil, p.err
	}
	return &SubscriptionSnapshot{TenantID: tenantID, PlanCode: p.code, EffectivePlanCode: p.code, SeatLimit: p.seats}, nil
}

func (p *invitePlan) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*SubscriptionSnapshot, error) {
	return p.GetSubscriptionSnapshot(ctx, user.TenantID)
}

type inviteFixture struct {
	*changeFixture
	t     *testing.T
	plan  *invitePlan
	sales models.WhatsAppRole
	other models.WhatsAppRole
}

func newInviteFixture(t *testing.T, seats int) *inviteFixture {
	f := &inviteFixture{changeFixture: newChangeFixture(t), t: t, plan: &invitePlan{code: PlanCodeBusiness, seats: seats}}
	if err := f.db.AutoMigrate(&models.SeatInvitation{}, &models.WhatsAppRole{}); err != nil {
		t.Fatal(err)
	}
	f.SetBillingService(f.plan)
	f.sales = models.WhatsAppRole{TenantID: f.workspace.ID, Name: "Sales", IsDefault: true}
	f.other = models.WhatsAppRole{TenantID: f.workspace.ID, Name: "Support"}
	f.create(&f.sales)
	f.create(&f.other)
	return f
}

func (f *inviteFixture) create(v any) {
	f.t.Helper()
	if err := f.db.Create(v).Error; err != nil {
		f.t.Fatal(err)
	}
}

func (f *inviteFixture) reload(id uint) models.User {
	f.t.Helper()
	var u models.User
	if err := f.db.First(&u, id).Error; err != nil {
		f.t.Fatal(err)
	}
	return u
}

func allowSeats(*gorm.DB) error { return nil }

func (f *inviteFixture) invite(email string, seat *models.User) (*models.SeatInvitation, error) {
	invite := SeatInvite{TenantID: f.workspace.ID, Email: email, Locale: "en", Authorize: allowSeats}
	if seat != nil {
		invite.SeatID = &seat.ID
	}
	return f.InviteToSeat(context.Background(), invite)
}

// token reads the link of the latest email.
func (f *inviteFixture) token() string {
	f.t.Helper()
	msg := f.mail.sent[len(f.mail.sent)-1]
	_, rest, ok := strings.Cut(msg.Text, "https://portal.example.test/accept-invitation#token=")
	if !ok {
		f.t.Fatalf("no link in %q", msg.Text)
	}
	token, _, _ := strings.Cut(rest, "\n")
	return token
}

func (f *inviteFixture) accept(token string) error {
	_, err := f.AcceptSeatInvitation(context.Background(), AcceptSeatInvitationRequest{Token: token, DisplayName: " Mei ", Password: "password123", Consent: true})
	return err
}

func (f *inviteFixture) age(d time.Duration) {
	f.t.Helper()
	for _, sql := range []string{
		"UPDATE seat_invitations SET sent_at = DATE_SUB(sent_at, INTERVAL ? SECOND), expires_at = DATE_SUB(expires_at, INTERVAL ? SECOND)",
	} {
		if err := f.db.Exec(sql, int(d.Seconds()), int(d.Seconds())).Error; err != nil {
			f.t.Fatal(err)
		}
	}
	if err := f.db.Exec("UPDATE account_email_budgets SET sent_at = '[]'").Error; err != nil {
		f.t.Fatal(err)
	}
}

func (f *inviteFixture) used() int64 {
	f.t.Helper()
	n, err := repositories.NewUserRepository(f.db).CountBoundWhatsAppSeatsByTenant(context.Background(), f.workspace.ID)
	if err != nil {
		f.t.Fatal(err)
	}
	return n
}

func (f *inviteFixture) want(step string, err, want error) {
	f.t.Helper()
	if !errors.Is(err, want) {
		f.t.Fatalf("%s: got %v, want %v", step, err, want)
	}
}

func TestInviteAndJoinMySQL(t *testing.T) {
	f := newInviteFixture(t, 2)
	ctx := context.Background()

	invitation, err := f.invite(" Mei@Example.test ", nil)
	f.want("invite", err, nil)
	first := f.token()
	if invitation.Email != "mei@example.test" || invitation.TokenDigest == first || *invitation.WhatsAppRoleID != f.sales.ID || f.used() != 1 {
		t.Fatalf("invitation %+v, %d seats used", invitation, f.used())
	}
	_, err = f.invite("mei@example.test", nil)
	f.want("same address", err, repositories.ErrInvitationExists)
	_, err = f.invite("old@example.test", nil)
	f.want("address of an account", err, repositories.ErrEmailInUse)
	_, err = f.invite("nobody", nil)
	f.want("no address", err, ErrInvalidEmail)

	// A new link replaces the old one, once a minute.
	var cooldown *ResendCooldownError
	if _, err = f.ResendSeatInvitation(ctx, f.workspace.ID, invitation.ID, "en", allowSeats); !errors.As(err, &cooldown) || cooldown.RetryAfter > time.Minute {
		t.Fatalf("second email at once: %v", err)
	}
	if _, err := f.InspectSeatInvitation(ctx, first); err != nil {
		t.Fatalf("a refused email replaced the link: %v", err)
	}
	f.age(2 * time.Minute)
	_, err = f.ResendSeatInvitation(ctx, f.workspace.ID+1, invitation.ID, "en", allowSeats)
	f.want("another workspace", err, repositories.ErrInvitationNotFound)
	again, err := f.ResendSeatInvitation(ctx, f.workspace.ID, invitation.ID, "zh", allowSeats)
	f.want("resend", err, nil)
	if again.ID != invitation.ID || time.Until(again.ExpiresAt) < 7*24*time.Hour-time.Minute || f.used() != 1 {
		t.Fatalf("resent %+v", again)
	}
	f.want("replaced link", f.accept(first), repositories.ErrInvitationInvalid)
	token := f.token()

	info, err := f.InspectSeatInvitation(ctx, token)
	if err != nil || info.Email != "mei@example.test" || info.Handover {
		t.Fatalf("inspect: %+v %v", info, err)
	}
	_, err = f.AcceptSeatInvitation(ctx, AcceptSeatInvitationRequest{Token: token, Password: "password123"})
	f.want("without consent", err, ErrConsentRequired)
	_, err = f.AcceptSeatInvitation(ctx, AcceptSeatInvitationRequest{Token: token, Password: "short", Consent: true})
	f.want("weak password", err, ErrWeakPassword)

	// Two answers at once create one member.
	var wg sync.WaitGroup
	results := make([]error, 4)
	for i := range results {
		wg.Go(func() { results[i] = f.accept(token) })
	}
	wg.Wait()
	joined := 0
	for _, err := range results {
		if err == nil {
			joined++
		} else if !errors.Is(err, repositories.ErrInvitationInvalid) && !errors.Is(err, repositories.ErrEmailInUse) {
			t.Fatalf("concurrent answer: %v", err)
		}
	}
	if joined != 1 || f.used() != 1 {
		t.Fatalf("%d members joined, %d seats used", joined, f.used())
	}

	signedIn, err := f.LoginWithEmail(ctx, "mei@example.test", "password123")
	if err != nil {
		t.Fatal(err)
	}
	member := signedIn.User
	if member.Role != "user" || !member.EmailVerified || member.DisplayName != "Mei" || *member.WhatsAppRoleID != f.sales.ID || signedIn.AdminToken != "" {
		t.Fatalf("member %+v", member)
	}
	// The first number uses the seat that the member has, also when the workspace is full.
	f.plan.seats = 1
	bound, err := f.BindAuthenticatedWhatsAppAccount(ctx, member, BindWhatsAppRequest{ExternalID: "6580001111@c.us"})
	f.want("first number", err, nil)
	if bound.User.ID != member.ID || f.used() != 1 {
		t.Fatalf("bound %+v, %d seats used", bound.User, f.used())
	}
	_, err = f.BindAuthenticatedWhatsAppAccount(ctx, bound.User, BindWhatsAppRequest{ExternalID: "6580002222@c.us"})
	f.want("second number", err, ErrWhatsAppMismatch)
}

func TestInvitationSeatsMySQL(t *testing.T) {
	f := newInviteFixture(t, 1)
	ctx := context.Background()
	invitation, err := f.invite("a@example.test", nil)
	f.want("last seat", err, nil)
	token := f.token()
	_, err = f.invite("b@example.test", nil)
	f.want("full", err, repositories.ErrDestinationFull)

	// Fewer seats than invitations: the link says so and still works later.
	f.plan.seats = 0
	f.want("accept without a seat", f.accept(token), repositories.ErrDestinationFull)
	f.plan.seats = 1
	if _, err := f.InspectSeatInvitation(ctx, token); err != nil {
		t.Fatal(err)
	}

	// An expired invitation takes no seat and can be sent again if one is free.
	f.age(8 * 24 * time.Hour)
	f.want("expired link", f.accept(token), repositories.ErrInvitationInvalid)
	b, err := f.invite("b@example.test", nil)
	f.want("freed seat", err, nil)
	_, err = f.ResendSeatInvitation(ctx, f.workspace.ID, invitation.ID, "en", allowSeats)
	f.want("resend without a seat", err, repositories.ErrDestinationFull)
	f.want("withdraw", f.WithdrawSeatInvitation(ctx, f.workspace.ID, b.ID, allowSeats), nil)
	f.want("withdraw twice", f.WithdrawSeatInvitation(ctx, f.workspace.ID, b.ID, allowSeats), repositories.ErrInvitationNotFound)
	f.want("withdrawn link", f.accept(f.token()), repositories.ErrInvitationInvalid)
	// A new invitation replaces an expired one for the address. A deleted role becomes the default.
	c, err := f.InviteToSeat(ctx, SeatInvite{TenantID: f.workspace.ID, Email: "a@example.test", RoleID: &f.other.ID, RoleSet: true, Authorize: allowSeats})
	f.want("invite again", err, nil)
	if c.ID == invitation.ID || *c.WhatsAppRoleID != f.other.ID {
		t.Fatalf("invited again: %+v", c)
	}
	if err := f.db.Delete(&f.other).Error; err != nil {
		t.Fatal(err)
	}
	f.want("accept with a deleted role", f.accept(f.token()), nil)
	var member models.User
	if err := f.db.Where("email = ?", "a@example.test").First(&member).Error; err != nil || *member.WhatsAppRoleID != f.sales.ID {
		t.Fatalf("member %+v %v", member, err)
	}

	f.plan.seats = 200
	foreign := uint(999)
	_, err = f.InviteToSeat(ctx, SeatInvite{TenantID: f.workspace.ID, Email: "role@example.test", RoleID: &foreign, RoleSet: true, Authorize: allowSeats})
	f.want("role of another workspace", err, repositories.ErrSeatRoleNotFound)
	denied := errors.New("denied")
	_, err = f.InviteToSeat(ctx, SeatInvite{TenantID: f.workspace.ID, Email: "denied@example.test", Authorize: func(*gorm.DB) error { return denied }})
	f.want("without permission", err, denied)
	f.plan.code = PlanCodePro
	_, err = f.invite("pro@example.test", nil)
	f.want("Pro", err, ErrUpgradeRequired)
	f.plan.code = PlanCodeBusiness

	// 100 emails a day for a workspace.
	f.age(0)
	for i := range 100 {
		if _, err := f.invite(fmt.Sprintf("m%d@example.test", i), nil); err != nil {
			t.Fatalf("invitation %d: %v", i, err)
		}
	}
	var cooldown *ResendCooldownError
	if _, err = f.invite("m100@example.test", nil); !errors.As(err, &cooldown) || cooldown.RetryAfter < 23*time.Hour {
		t.Fatalf("invitation 101: %v", err)
	}
}

func TestSeatHandoverMySQL(t *testing.T) {
	f := newInviteFixture(t, 1)
	ctx := context.Background()
	subject := "google-ali"
	seat := &models.User{TenantID: f.workspace.ID, ExternalID: "6580001111@c.us", Email: "ali@example.test", EmailVerified: true,
		Password: "old", GoogleSub: &subject, Role: "user", Status: "active", DisplayName: "Ali", Phone: "6580001111", WhatsAppRoleID: &f.other.ID}
	f.create(seat)

	_, err := f.invite("mei@example.test", f.owner)
	f.want("owner", err, repositories.ErrSeatOwner)
	_, err = f.invite("ali@example.test", seat)
	f.want("same person", err, repositories.ErrEmailInUse)
	if f.reload(seat.ID).Status != "active" {
		t.Fatal("a refused handover changed the seat")
	}

	// The seat is inactive at once, and its place goes to the invitation.
	_, err = f.invite("mei@example.test", seat)
	f.want("handover", err, nil)
	if got := f.reload(seat.ID); got.Status != "inactive" || got.CredentialVersion != seat.CredentialVersion+1 || f.used() != 1 {
		t.Fatalf("seat %+v, %d used", got, f.used())
	}
	_, err = f.invite("other@example.test", seat)
	f.want("second handover", err, repositories.ErrInvitationExists)
	f.want("activate meanwhile", repositories.ReleaseHandover(f.db, seat.ID), repositories.ErrHandoverOpen)

	f.want("accept", f.accept(f.token()), nil)
	got := f.reload(seat.ID)
	if got.Status != "active" || got.Email != "mei@example.test" || got.DisplayName != "Mei" || got.GoogleSub != nil || got.Password == "old" ||
		got.ExternalID != seat.ExternalID || got.Phone != seat.Phone || *got.WhatsAppRoleID != f.other.ID || !got.JoinedAt.Equal(*seat.JoinedAt) ||
		got.CredentialVersion != seat.CredentialVersion+2 || f.used() != 1 {
		t.Fatalf("handed over seat %+v", got)
	}
	signedIn, err := f.LoginWithEmail(ctx, "mei@example.test", "password123")
	f.want("sign in", err, nil)
	_, err = f.BindAuthenticatedWhatsAppAccount(ctx, signedIn.User, BindWhatsAppRequest{ExternalID: seat.ExternalID})
	f.want("same number", err, nil)

	// An expired handover does not block the seat. Its link and its resend stay useless.
	invitation, err := f.invite("ben@example.test", &got)
	f.want("handover to Ben", err, nil)
	token := f.token()
	f.age(8 * 24 * time.Hour)
	f.want("activate after it expired", repositories.ReleaseHandover(f.db, seat.ID), nil)
	f.want("expired handover", f.accept(token), repositories.ErrInvitationInvalid)
	_, err = f.ResendSeatInvitation(ctx, f.workspace.ID, invitation.ID, "en", allowSeats)
	f.want("resend a removed handover", err, repositories.ErrInvitationNotFound)
}

// Withdrawing a handover leaves the same seat behind on every plan, and it can be activated again.
func TestWithdrawHandoverOnEveryPlanMySQL(t *testing.T) {
	for _, plan := range []string{PlanCodeBusiness, PlanCodePro, PlanCodeFree} {
		t.Run(plan, func(t *testing.T) {
			f := newInviteFixture(t, 3)
			ctx := context.Background()
			seat := &models.User{TenantID: f.workspace.ID, ExternalID: "6580001111@c.us", Email: "ali@example.test", EmailVerified: true,
				Password: "old", Role: "user", Status: "active", DisplayName: "Ali", Phone: "6580001111", WhatsAppRoleID: &f.other.ID}
			f.create(seat)
			invitation, err := f.invite("mei@example.test", seat)
			f.want("handover", err, nil)
			token, waiting := f.token(), f.reload(seat.ID)

			f.plan.code = plan
			f.want("withdraw", f.WithdrawSeatInvitation(ctx, f.workspace.ID, invitation.ID, allowSeats), nil)
			if got := f.reload(seat.ID); got.Status != "inactive" || !reflect.DeepEqual(got, waiting) {
				t.Fatalf("withdrawing changed the seat from %+v to %+v", waiting, got)
			}
			f.want("withdrawn link", f.accept(token), repositories.ErrInvitationInvalid)
			f.want("activate again", repositories.ReleaseHandover(f.db, seat.ID), nil)
		})
	}
}

func TestSeatOrderFollowsTheJoinTimeMySQL(t *testing.T) {
	f := newInviteFixture(t, 1)
	ctx := context.Background()
	// The first user was moved here from another workspace after the second one was created.
	joined := time.Now().Add(time.Second).Truncate(time.Millisecond)
	moved := &models.User{TenantID: f.workspace.ID, ExternalID: "6580001111@c.us", Role: "user", Status: "active", JoinedAt: &joined}
	f.create(moved)
	early := &models.User{TenantID: f.workspace.ID, ExternalID: "6580002222@c.us", Role: "user", Status: "active"}
	f.create(early)
	users := repositories.NewUserRepository(f.db)
	rows := []models.User{f.reload(moved.ID), f.reload(early.ID)}
	OrderSeats(rows)
	for i, u := range rows {
		if before, err := users.CountSeatsBefore(ctx, &u); err != nil || before != int64(i) {
			t.Fatalf("user %d: %d seats before it, want %d, %v", u.ID, before, i, err)
		}
	}
	if rows[0].ID != early.ID {
		t.Fatal("the moved user keeps the plan before the one who was there")
	}
}

func TestInvitationEmailKeepsTheNameInOneLine(t *testing.T) {
	msg := buildInvitationEmail("a@example.test", "Acme\r\n\r\nPay here: "+strings.Repeat("x", 200), "LINK", "en", true)
	first, _, _ := strings.Cut(msg.Text, "\n")
	if !strings.HasPrefix(first, `"Acme Pay here: xxx`) || len(first) > 140 || !strings.Contains(msg.Text, "take over") {
		t.Fatalf("got %q", msg.Text)
	}
}

func TestInvitationEmailLeavesOutAWebAddress(t *testing.T) {
	for name, want := range map[string]string{
		"Acme Pte. Ltd.": "Acme Pte. Ltd.", "Tan & Co": "Tan & Co", "阿明贸易": "阿明贸易", "Ac\u202eme\u200b": "Acme", " \t": "",
		"Pay at https://bad.example": "", "WWW.bad": "", "bad.example/pay": "", "bad.exa\u200bmple": "",
		"bad。example": "", "bad．example": "", "नमस्ते.भारत": "", "...": "", "\u115f": "", "7": "7",
	} {
		if got := invitationWorkspaceName(name); got != want {
			t.Errorf("%q becomes %q, want %q", name, got, want)
		}
		for _, locale := range []string{"en", "zh"} {
			text := buildInvitationEmail("a@example.test", name, "LINK", locale, false).Text
			if strings.Contains(text, "bad") || strings.Contains(text, "“”") || strings.Contains(text, `""`) || strings.Contains(text, "%!") || !strings.Contains(text, "LINK") {
				t.Errorf("%q: %q", name, text)
			}
		}
	}
}

func TestInvitationIsNotAcceptedWithoutThePlan(t *testing.T) {
	f := newInviteFixture(t, 3)
	if _, err := f.invite("new@example.test", nil); err != nil {
		t.Fatal(err)
	}
	token := f.token()
	f.plan.err = errors.New("the plan cannot be read")
	f.want("plan not readable", f.accept(token), f.plan.err)
	f.plan.err = nil
	f.want("plan readable again", f.accept(token), nil)
}
