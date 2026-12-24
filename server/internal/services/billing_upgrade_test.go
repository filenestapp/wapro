package services

import (
	"context"
	"errors"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestCheckoutChangesAnExistingSubscription(t *testing.T) {
	ctx := context.Background()
	const checkout, confirm = "https://checkout.example.test", "https://confirm.example.test"
	for _, test := range []struct {
		name, status, price, interval string
		seats                         int
		schedule                      string
		invoice                       string
		req                           CheckoutSessionRequest
		link                          string
		err                           error
	}{
		{name: "pro to business", status: "active", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business", Quantity: 5}, link: confirm},
		{name: "stripe trial to business", status: "trialing", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business"}, link: confirm},
		{name: "monthly pro to yearly business", status: "active", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business", Interval: "year"}, link: confirm},
		{name: "yearly pro to yearly business", status: "active", price: "price_pro_year", interval: "year", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business", Interval: "year"}, link: confirm},
		{name: "yearly pro to monthly business", status: "active", price: "price_pro_year", interval: "year", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business"}, err: ErrYearlyPlanOnly},
		{name: "yearly business to monthly", status: "active", price: "price_business_year", interval: "year", seats: 3,
			req: CheckoutSessionRequest{PlanCode: "business"}, link: confirm},
		{name: "business to pro", status: "active", price: "price_business", interval: "month", seats: 5,
			req: CheckoutSessionRequest{PlanCode: "pro"}, link: confirm},
		{name: "more seats", status: "active", price: "price_business", interval: "month", seats: 3,
			req: CheckoutSessionRequest{PlanCode: "business", Quantity: 4}, link: confirm},
		{name: "same business", status: "active", price: "price_business", interval: "month", seats: 3,
			req: CheckoutSessionRequest{PlanCode: "business"}, err: ErrPlanUnchanged},
		{name: "same pro", status: "active", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "pro"}, err: ErrPlanUnchanged},
		{name: "scheduled change", status: "active", price: "price_pro", interval: "month", seats: 1, schedule: "sub_sched_7",
			req: CheckoutSessionRequest{PlanCode: "business"}, err: ErrSeatChangeScheduled},
		{name: "past due", status: "past_due", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business"}, err: ErrPaymentDue},
		{name: "unpaid", status: "unpaid", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business"}, err: ErrPaymentDue},
		{name: "open invoice", status: "active", price: "price_business", interval: "month", seats: 3, invoice: "open",
			req: CheckoutSessionRequest{PlanCode: "business", Quantity: 5}, err: ErrPaymentDue},
		{name: "invoice given up", status: "active", price: "price_pro", interval: "month", seats: 1, invoice: "uncollectible",
			req: CheckoutSessionRequest{PlanCode: "business"}, err: ErrPaymentDue},
		{name: "ended", status: "canceled", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business"}, link: checkout},
		{name: "never paid", status: "incomplete_expired", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "business"}, link: checkout},
	} {
		t.Run(test.name, func(t *testing.T) {
			remote := remoteSeats(test.price, test.seats)
			remote.Status, remote.Schedule = test.status, test.schedule
			remote.Items.Data[0].Price.Recurring.Interval = test.interval
			if test.invoice != "" {
				remote.LatestInvoice = &StripeInvoice{Status: test.invoice}
			}
			stripe := &fakeStripeClient{checkoutURL: checkout, portalURL: confirm, remoteSub: remote}
			if test.link != checkout {
				stripe.subs = []StripeSubscriptionObject{*remote}
			}
			s, repo := seatBilling(t, stripe)
			// The stored status can be older than the one in Stripe, which decides.
			repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodePro, Status: "active", StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_7"}

			test.req.SuccessURL, test.req.CancelURL = "https://done.example.test", "https://back.example.test"
			link, err := s.CreateCheckoutSession(ctx, 7, test.req)
			if link != test.link || !errors.Is(err, test.err) {
				t.Fatalf("got %q, %v", link, err)
			}
			if (stripe.checkout.PriceID != "") != (test.link == checkout) || (stripe.subscriptionUpdate.PriceID != "") != (test.link == confirm) {
				t.Fatalf("checkout %+v, update %+v", stripe.checkout, stripe.subscriptionUpdate)
			}
			if test.link != confirm {
				return
			}
			want := StripeSubscriptionUpdateRequest{CustomerID: "cus_7", SubscriptionID: "sub_7", ItemID: "si_7",
				PriceID: "price_" + test.req.PlanCode, Quantity: max(test.req.Quantity, 1),
				ReturnURL: "https://back.example.test", CompletedURL: "https://done.example.test"}
			if test.req.PlanCode == PlanCodeBusiness {
				want.Quantity = max(test.req.Quantity, 3)
			}
			if test.req.Interval == "year" {
				want.PriceID += "_year"
			}
			if stripe.subscriptionUpdate != want {
				t.Errorf("got %+v, want %+v", stripe.subscriptionUpdate, want)
			}
		})
	}
}

func TestCheckoutStopsWhenStripeCannotBeRead(t *testing.T) {
	stripe := &fakeStripeClient{checkoutURL: "https://checkout.example.test", readErr: errors.New("stripe is down")}
	s, repo := seatBilling(t, stripe)
	repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodePro, Status: "canceled", StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_7"}
	if link, err := s.CreateCheckoutSession(context.Background(), 7, CheckoutSessionRequest{PlanCode: "business"}); err == nil || stripe.checkout.PriceID != "" {
		t.Fatalf("got %q, %v", link, err)
	}
}
