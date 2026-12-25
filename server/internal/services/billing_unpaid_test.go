package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// Stripe changes the plan, the seats and the period before the payment. The workspace gets them
// only when the invoice is paid.
func TestOnlyPaidChangesCount(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	paidUntil, nextPeriod := now.Add(10*24*time.Hour), now.Add(40*24*time.Hour)
	remote := func(id, price string, seats int, status, invoice string, until time.Time) StripeSubscriptionObject {
		sub := customerSubscription(id, status, price, 1)
		sub.Items.Data[0].Quantity = seats
		sub.CurrentPeriodEnd = until.Unix()
		sub.LatestInvoice = &StripeInvoice{Status: invoice}
		return sub
	}
	trial := func() *models.Subscription {
		return &models.Subscription{TenantID: 7, PlanCode: PlanCodePro, Status: "trialing", SeatLimit: 1, AICreditsLimit: 2000, StorageLimitMB: 2048, StripeCustomerID: "cus_7", TrialEndsAt: &paidUntil}
	}
	type limits struct {
		plan                    string
		seats, credits, storage int
	}
	free, pro := limits{PlanCodeFree, 1, 50, 100}, limits{PlanCodePro, 1, 2000, 2048}
	business := func(seats int) limits {
		return limits{PlanCodeBusiness, seats, 10000 + (seats-3)*2000, 10240 + (seats-3)*2048}
	}

	for _, test := range []struct {
		name string
		// before is the last state that was paid. Without it the workspace is on the free trial.
		before *StripeSubscriptionObject
		change StripeSubscriptionObject
		status string
		want   limits
		// after is what is left once the paid period has ended.
		after limits
	}{
		{"first payment open", nil, remote("sub_7", "price_business", 5, "incomplete", "open", nextPeriod), "trialing", pro, free},
		{"first payment expired", nil, remote("sub_7", "price_business", 5, "incomplete_expired", "void", nextPeriod), "trialing", pro, free},
		{"first bank payment on its way", nil, remote("sub_7", "price_business", 5, "active", "open", nextPeriod), "trialing", pro, free},
		{"first bank payment failed", nil, remote("sub_7", "price_business", 5, "past_due", "open", nextPeriod), "trialing", pro, free},
		{"first payment", nil, remote("sub_7", "price_business", 5, "active", "paid", nextPeriod), "active", business(5), business(5)},
		{"upgrade declined", ptr(remote("sub_7", "price_pro", 1, "active", "paid", paidUntil)), remote("sub_7", "price_business", 5, "past_due", "open", nextPeriod), "past_due", pro, free},
		{"more seats declined", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 9, "past_due", "open", paidUntil), "past_due", business(3), free},
		{"more seats, payment on its way", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 9, "active", "open", paidUntil), "active", business(3), business(3)},
		{"more seats, invoice voided", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 9, "active", "void", paidUntil), "active", business(3), business(3)},
		// Stripe calls the subscription active again, but nobody paid.
		{"more seats, invoice given up", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 3, "active", "uncollectible", paidUntil), "unpaid", business(3), free},
		{"renewal, invoice given up", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 3, "active", "uncollectible", nextPeriod), "unpaid", business(3), free},
		{"more seats paid", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 9, "active", "paid", paidUntil), "active", business(9), business(9)},
		// The Stripe page keeps the old seats in the subscription until the payment succeeds.
		{"more seats declined on the Stripe page", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 3, "active", "open", paidUntil), "active", business(3), business(3)},
		{"renewal with fewer seats", ptr(remote("sub_7", "price_business", 9, "active", "paid", paidUntil)), remote("sub_7", "price_business", 4, "active", "paid", nextPeriod), "active", business(4), business(4)},
		{"renewal with fewer seats, not paid yet", ptr(remote("sub_7", "price_business", 9, "active", "paid", paidUntil)), remote("sub_7", "price_business", 4, "active", "open", nextPeriod), "active", business(9), business(9)},
		{"renewal of extra seats declined", ptr(remote("sub_7", "price_business", 9, "active", "paid", paidUntil)), remote("sub_7", "price_business", 9, "past_due", "open", nextPeriod), "past_due", business(9), free},
		{"renewal as Pro", ptr(remote("sub_7", "price_business", 9, "active", "paid", paidUntil)), remote("sub_7", "price_pro", 1, "active", "paid", nextPeriod), "active", pro, pro},
		{"renewal declined", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 3, "past_due", "open", nextPeriod), "past_due", business(3), free},
		{"renewal given up", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 3, "unpaid", "open", nextPeriod), "unpaid", business(3), free},
		{"canceled after a declined change", ptr(remote("sub_7", "price_business", 3, "active", "paid", paidUntil)), remote("sub_7", "price_business", 9, "canceled", "open", nextPeriod), "canceled", business(3), free},
	} {
		for _, kind := range []string{"customer.subscription.updated", "checkout.session.completed", "customer.subscription.pending_update_expired", "invoice.paid", "invoice.payment_failed", "invoice.voided", "invoice.marked_uncollectible"} {
			t.Run(test.name+"/"+kind, func(t *testing.T) {
				stripe := &fakeStripeClient{}
				s, repo := seatBilling(t, stripe)
				s.cfg.Billing.StripeWebhookSecret = "whsec_test"
				repo.subsByTenant[7] = trial()
				if test.before != nil {
					if err := s.applyStripeSubscriptionObject(ctx, 7, test.before, false); err != nil {
						t.Fatal(err)
					}
				}
				object := `{"id":"in_7","customer":"cus_7","subscription":"sub_7","metadata":{"tenant_id":"7","plan_code":"business"}}`
				if strings.HasPrefix(kind, "customer.subscription.") {
					object = `{"id":"sub_7","customer":"cus_7","status":"active","metadata":{"tenant_id":"7"}}`
				}
				stripe.remoteSub = &test.change
				payload := fmt.Appendf(nil, `{"id":"evt_1","type":%q,"data":{"object":%s}}`, kind, object)
				if err := s.HandleStripeWebhook(ctx, payload, signStripePayloadForTest(payload, "whsec_test", time.Now().Unix())); err != nil {
					t.Fatal(err)
				}
				// An unpaid first payment belongs to no plan of the workspace yet.
				open := test.change.LatestInvoice.Status == "open" && test.status != "trialing" && test.status != "canceled"
				for when, want := range map[time.Time]limits{now: test.want, paidUntil.Add(time.Hour): test.after} {
					s.nowFn = func() time.Time { return when }
					got, err := s.GetSubscriptionSnapshot(ctx, 7)
					if err != nil {
						t.Fatal(err)
					}
					if have := (limits{got.EffectivePlanCode, got.SeatLimit, got.AICreditsLimit, got.StorageLimitMB}); have != want || got.Status != test.status || got.HasOpenInvoice != open {
						t.Errorf("at %v: %+v %s, open invoice %v, want %+v %s, %v", when, have, got.Status, got.HasOpenInvoice, want, test.status, open)
					}
				}
			})
		}
	}
}

// After an invoice is given up, the invoice of the next period brings the plan back only when it is paid.
func TestGivenUpInvoiceAndTheNextPeriod(t *testing.T) {
	ctx := context.Background()
	stripe := &fakeStripeClient{portalURL: confirmPage}
	s, repo := seatBilling(t, stripe)
	paidUntil, now := time.Now().Add(24*time.Hour), time.Now()
	s.nowFn = func() time.Time { return now }
	for _, step := range []struct {
		status, invoice, stored string
	}{
		{"active", "paid", "active"},
		{"active", "uncollectible", "unpaid"},
		{"active", "draft", "unpaid"},
		{"active", "open", "unpaid"},
		{"past_due", "open", "past_due"},
		{"active", "uncollectible", "unpaid"},
		{"active", "paid", "active"},
	} {
		sub := customerSubscription("sub_7", step.status, "price_business", 1)
		sub.Items.Data[0].Quantity = 3
		sub.LatestInvoice = &StripeInvoice{Status: step.invoice}
		sub.CurrentPeriodEnd = paidUntil.Unix()
		if err := s.applyStripeSubscriptionObject(ctx, 7, &sub, false); err != nil {
			t.Fatal(err)
		}
		stripe.remoteSub, stripe.subs = &sub, []StripeSubscriptionObject{sub}
		_, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business", Quantity: 9})
		if due := errors.Is(err, ErrPaymentDue); due == (step.stored == "active") {
			t.Errorf("%+v: change of the plan: %v", step, err)
		}
		// While the paid period still runs, only the unpaid invoice stops more seats.
		later := now
		now = time.Now()
		_, err = s.CreateSeatChangeSession(ctx, 7, seatRequest(&sub, 9))
		now = later
		if due := errors.Is(err, ErrPaymentDue); due == (step.stored == "active") {
			t.Errorf("%+v: change of the seats: %v", step, err)
		}
		if step.stored == "active" {
			now, paidUntil = paidUntil.Add(time.Hour), paidUntil.Add(30*24*time.Hour)
			continue
		}
		got, err := s.GetSubscriptionSnapshot(ctx, 7)
		if err != nil || got.Status != step.stored || got.EffectivePlanCode != PlanCodeFree {
			t.Errorf("%+v: %s %s, %v", step, got.Status, got.EffectivePlanCode, err)
		}
	}
	if got := repo.subsByTenant[7]; got.Status != "active" || got.PlanCode != PlanCodeBusiness {
		t.Errorf("stored %+v", got)
	}
}

// A failed change that Stripe voids leaves the period that is paid.
func TestVoidedChangeEndsThePastDueState(t *testing.T) {
	s, repo := seatBilling(t, &fakeStripeClient{})
	for _, step := range [][2]string{{"active", "paid"}, {"past_due", "open"}, {"active", "void"}} {
		sub := customerSubscription("sub_7", step[0], "price_business", 1)
		sub.LatestInvoice = &StripeInvoice{Status: step[1]}
		if err := s.applyStripeSubscriptionObject(context.Background(), 7, &sub, false); err != nil {
			t.Fatal(err)
		}
		if got := repo.subsByTenant[7].Status; got != step[0] {
			t.Errorf("%v: stored %s", step, got)
		}
	}
}

func ptr[T any](value T) *T { return &value }

// Events name the invoice by its ID only, which does not tell whether it is paid.
func TestInvoiceOfASubscription(t *testing.T) {
	for data, want := range map[string]bool{
		`{"status":"active","latest_invoice":{"status":"paid"}}`:   true,
		`{"status":"trialing","latest_invoice":{"status":"paid"}}`: true,
		`{"status":"active","latest_invoice":null}`:                true,
		`{"status":"active","latest_invoice":"in_7"}`:              false,
		`{"status":"active","latest_invoice":{"status":"draft"}}`:  false,
		`{"status":"past_due","latest_invoice":{"status":"paid"}}`: false,
	} {
		var sub StripeSubscriptionObject
		if err := json.Unmarshal([]byte(data), &sub); err != nil || sub.paid() != want {
			t.Errorf("%s: %v, %v", data, sub.paid(), err)
		}
	}
}

func TestSnapshotNamesARunningStripeSubscription(t *testing.T) {
	for _, test := range []struct {
		id, status string
		want       bool
	}{
		{"", "trialing", false}, // also after a checkout that was opened but not paid
		{"", "free", false},
		{"sub_7", "trialing", true},
		{"sub_7", "active", true},
		{"sub_7", "past_due", true},
		{"sub_7", "unpaid", true},
		{"sub_7", "canceled", false},
	} {
		s, repo := seatBilling(t, &fakeStripeClient{})
		repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodePro, Status: test.status, StripeCustomerID: "cus_7", StripeSubscriptionID: test.id}
		got, err := s.GetSubscriptionSnapshot(context.Background(), 7)
		if err != nil || !got.HasStripeCustomer || got.HasStripeSubscription != test.want {
			t.Errorf("%q %s: %+v, %v", test.id, test.status, got, err)
		}
	}
}
