package services

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func seatBilling(t *testing.T, stripe *fakeStripeClient) (*billingService, *fakeBillingRepo) {
	t.Helper()
	cfg := &config.Config{}
	cfg.Billing.StripePriceProMonthly = "price_pro"
	cfg.Billing.StripePriceProYearly = "price_pro_year"
	cfg.Billing.StripePriceBusinessMonthly = "price_business"
	cfg.Billing.StripePriceBusinessYearly = "price_business_year"
	cfg.Billing.StripePortalConfigurationPro = "bpc_pro"
	cfg.Billing.StripePortalReturnURL = "https://portal.example.test/billing"
	repo := newFakeBillingRepo()
	tenants := &fakeTenantRepo{tenants: map[uint]*models.Tenant{7: {BaseModel: models.BaseModel{ID: 7}, StripeCustomerID: "cus_7", IsActive: true}}}
	s := NewBillingService(repo, tenants, &fakeUserRepo{}, stripe, cfg).(*billingService)
	if err := s.SeedDefaultPlans(context.Background()); err != nil {
		t.Fatal(err)
	}
	return s, repo
}

func remoteSeats(price string, quantity int) *StripeSubscriptionObject {
	remote := &StripeSubscriptionObject{ID: "sub_7", Customer: "cus_7", Status: "active"}
	item := StripeSubscriptionItem{ID: "si_7", Quantity: quantity}
	item.Price.ID = price
	remote.Items.Data = []StripeSubscriptionItem{item}
	return remote
}

// seatRequest asks for a total of seats after the customer saw this subscription.
func seatRequest(shown *StripeSubscriptionObject, seats int) SeatChangeRequest {
	item, ends := shown.Items.Data[0], shown.endsWithPeriod()
	current := &SeenSubscription{Seats: max(item.Quantity, 3), Interval: item.Price.Recurring.Interval, CancelAtPeriodEnd: &ends}
	if shown.CurrentPeriodEnd > 0 {
		end := time.Unix(shown.CurrentPeriodEnd, 0)
		current.PeriodEnd = &end
	}
	return SeatChangeRequest{Seats: seats, Current: current}
}

func TestQuantityIsTheTotalNumberOfSeats(t *testing.T) {
	ctx := context.Background()
	for _, test := range []struct {
		plan, price      string
		quantity, seats  int
		credits, storage int
	}{
		{"business", "price_business", 0, 3, 10000, 10240},
		{"business", "price_business", 1, 3, 10000, 10240},
		{"business", "price_business", 3, 3, 10000, 10240},
		{"business", "price_business", 4, 4, 12000, 12288},
		{"business", "price_business", 10, 10, 24000, 24576},
		{"business", "price_business", 100, 100, 204000, 208896},
		{"pro", "price_pro", 0, 1, 2000, 2048},
		{"pro", "price_pro", 5, 1, 2000, 2048},
	} {
		stripe := &fakeStripeClient{}
		s, repo := seatBilling(t, stripe)
		if _, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: test.plan, Quantity: test.quantity}); err != nil {
			t.Fatal(err)
		}
		if stripe.checkout.Quantity != test.seats || stripe.checkout.PriceID != test.price {
			t.Errorf("%s x %d: checkout of %d seats at %s", test.plan, test.quantity, stripe.checkout.Quantity, stripe.checkout.PriceID)
		}
		if err := s.applyStripeSubscriptionObject(ctx, 7, remoteSeats(test.price, test.quantity), false); err != nil {
			t.Fatal(err)
		}
		if sub := repo.subsByTenant[7]; sub.SeatLimit != test.seats || sub.PlanCode != test.plan || sub.AICreditsLimit != test.credits || sub.StorageLimitMB != test.storage {
			t.Errorf("%s x %d: stored %d seats of %s with %d credits and %d MB", test.plan, test.quantity, sub.SeatLimit, sub.PlanCode, sub.AICreditsLimit, sub.StorageLimitMB)
		}
	}
}

func TestUsedAICreditsCountAgainstTheNewNumberOfSeats(t *testing.T) {
	ctx := context.Background()
	for _, test := range []struct{ before, used, after, left int }{
		{4, 10001, 3, 0},
		{3, 9500, 5, 4500},
	} {
		s, _ := seatBilling(t, &fakeStripeClient{})
		seats := func(quantity int) {
			if err := s.applyStripeSubscriptionObject(ctx, 7, remoteSeats("price_business", quantity), false); err != nil {
				t.Fatal(err)
			}
		}
		seats(test.before)
		if _, _, err := s.ConsumeAICredits(ctx, 7, 1, "ai.translator", test.used); err != nil {
			t.Fatalf("%d credits with %d seats: %v", test.used, test.before, err)
		}
		seats(test.after)
		snapshot, err := s.GetSubscriptionSnapshot(ctx, 7)
		if err != nil || snapshot.AICreditsRemaining != test.left {
			t.Fatalf("%d to %d seats: %d credits left, want %d (%v)", test.before, test.after, snapshot.AICreditsRemaining, test.left, err)
		}
		if test.left > 0 {
			if _, _, err := s.ConsumeAICredits(ctx, 7, 1, "ai.translator", test.left); err != nil {
				t.Errorf("the credits that are left: %v", err)
			}
		}
		if _, _, err := s.ConsumeAICredits(ctx, 7, 1, "ai.translator", 1); !errors.Is(err, ErrAIQuotaExceeded) {
			t.Errorf("%d to %d seats, one credit too many: %v", test.before, test.after, err)
		}
	}
}

func TestExtraSeatsRaiseTheUploadLimit(t *testing.T) {
	ctx := context.Background()
	s, _ := seatBilling(t, &fakeStripeClient{})
	if err := s.applyStripeSubscriptionObject(ctx, 7, remoteSeats("price_business", 4), false); err != nil {
		t.Fatal(err)
	}
	if limit, err := NewStorageLimit(s)(ctx, 7); err != nil || limit != 12<<30 {
		t.Errorf("4 seats: %d bytes %v", limit, err)
	}
}

func TestSeatsOfAPlanThatOnlyTheMetadataNames(t *testing.T) {
	s, repo := seatBilling(t, &fakeStripeClient{})
	remote := remoteSeats("price_unknown", 9)
	remote.Metadata = map[string]string{"plan_code": "business"}
	if err := s.applyStripeSubscriptionObject(context.Background(), 7, remote, false); err != nil {
		t.Fatal(err)
	}
	if sub := repo.subsByTenant[7]; sub.PlanCode != "business" || sub.SeatLimit != 9 || sub.AICreditsLimit != 22000 || sub.StorageLimitMB != 22528 {
		t.Errorf("%s with %d seats, %d credits and %d MB", sub.PlanCode, sub.SeatLimit, sub.AICreditsLimit, sub.StorageLimitMB)
	}
}

func TestChangingTheSeatsOfABusinessPlan(t *testing.T) {
	ctx := context.Background()
	stripe := &fakeStripeClient{portalURL: "https://confirm.example.test", remoteSub: remoteSeats("price_business", 4)}
	s, repo := seatBilling(t, stripe)
	change := func(seats int) error {
		stripe.subscriptionUpdate = StripeSubscriptionUpdateRequest{}
		link, err := s.CreateSeatChangeSession(ctx, 7, seatRequest(stripe.remoteSub, seats))
		if (err == nil) != (link == stripe.portalURL) || (err != nil && stripe.subscriptionUpdate.Quantity != 0) {
			t.Fatalf("%d seats: %q %v %+v", seats, link, err, stripe.subscriptionUpdate)
		}
		return err
	}
	if err := change(5); !errors.Is(err, ErrUpgradeRequired) {
		t.Fatalf("without a subscription: %v", err)
	}
	if err := s.applyStripeSubscriptionObject(ctx, 7, stripe.remoteSub, false); err != nil {
		t.Fatal(err)
	}
	for _, seats := range []int{MaxBusinessSeats, 10, 3} {
		want := StripeSubscriptionUpdateRequest{CustomerID: "cus_7", SubscriptionID: "sub_7", ItemID: "si_7", Quantity: seats, ReturnURL: "https://portal.example.test/billing"}
		if err := change(seats); err != nil || stripe.subscriptionUpdate != want {
			t.Fatalf("%v %+v", err, stripe.subscriptionUpdate)
		}
	}
	if repo.subsByTenant[7].SeatLimit != 4 {
		t.Fatal("the seats changed before the customer confirmed")
	}
	for _, seats := range []int{-1, 2, 4, MaxBusinessSeats + 1} {
		if err := change(seats); !errors.Is(err, ErrInvalidSeatCount) {
			t.Fatalf("%d seats: %v", seats, err)
		}
	}
	stripe.remoteSub.Status = "past_due"
	if err := change(6); !errors.Is(err, ErrPaymentDue) {
		t.Fatalf("with an unpaid invoice: %v", err)
	}
	stripe.remoteSub.Status = "active"
	stripe.remoteSub.LatestInvoice = &StripeInvoice{Status: "open"}
	if err := change(6); !errors.Is(err, ErrPaymentDue) {
		t.Fatalf("after a declined change: %v", err)
	}
	stripe.remoteSub.LatestInvoice = nil
	stripe.remoteSub.Schedule = "sub_sched_7"
	if err := change(6); !errors.Is(err, ErrSeatChangeScheduled) {
		t.Fatalf("with a scheduled change: %v", err)
	}
	stripe.remoteSub.Schedule = ""
	stripe.remoteSub.Items.Data[0].Price.ID = "price_pro"
	if err := change(6); !errors.Is(err, ErrUpgradeRequired) {
		t.Fatalf("after a change to Pro that is not stored yet: %v", err)
	}
	stripe.remoteSub.Items.Data[0].Price.ID = "price_unknown"
	if err := change(6); err == nil || errors.Is(err, ErrUpgradeRequired) {
		t.Fatalf("with an unknown price: %v", err)
	}
	stripe.remoteSub.Items.Data[0].Price.ID = "price_business"
	if _, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business", Quantity: MaxBusinessSeats + 1}); !errors.Is(err, ErrInvalidSeatCount) {
		t.Fatalf("checkout above the limit: %v", err)
	}

	past := time.Now().Add(-time.Hour)
	for name, sub := range map[string]models.Subscription{
		"pro":             {PlanCode: PlanCodePro, Status: "active", StripeSubscriptionID: "sub_7"},
		"ended":           {PlanCode: PlanCodeBusiness, Status: "canceled", StripeSubscriptionID: "sub_7", CurrentPeriodEnd: &past},
		"not from stripe": {PlanCode: PlanCodeBusiness, Status: "active"},
	} {
		sub.TenantID = 7
		repo.subsByTenant[7] = &sub
		if err := change(6); !errors.Is(err, ErrUpgradeRequired) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestSeatsChangeOnlyFromWhatTheCustomerSaw(t *testing.T) {
	ctx := context.Background()
	start, end := time.Now().Add(-10*24*time.Hour).Truncate(time.Second), time.Now().Add(20*24*time.Hour).Truncate(time.Second)
	business := func(quantity int) *StripeSubscriptionObject {
		remote := remoteSeats("price_business", quantity)
		remote.Items.Data[0].Price.Recurring.Interval = "month"
		remote.CurrentPeriodStart, remote.CurrentPeriodEnd = start.Unix(), end.Unix()
		return remote
	}
	later := end.Add(30 * 24 * time.Hour)
	ending := func(r *StripeSubscriptionObject) { r.CancelAtPeriodEnd = true }
	for _, test := range []struct {
		name     string
		shown    func(*StripeSubscriptionObject)
		now      func(*StripeSubscriptionObject)
		seen     func(*SeenSubscription)
		seats    int
		err      error
		stored   int
		interval string
		renews   bool
	}{
		{name: "nothing changed", seats: 6, stored: 5},
		{name: "seats paid, event not here yet", now: func(r *StripeSubscriptionObject) { r.Items.Data[0].Quantity = 8 }, seats: 6, err: ErrSubscriptionChanged, stored: 8},
		{name: "the new total is what Stripe has already", now: func(r *StripeSubscriptionObject) { r.Items.Data[0].Quantity = 6 }, seats: 6, err: ErrSubscriptionChanged, stored: 6},
		{name: "yearly now", now: func(r *StripeSubscriptionObject) {
			r.Items.Data[0].Price.ID, r.Items.Data[0].Price.Recurring.Interval = "price_business_year", "year"
		}, seats: 6, err: ErrSubscriptionChanged, stored: 5, interval: "year"},
		{name: "ends now", now: ending, seats: 6, err: ErrSubscriptionChanged, stored: 5},
		{name: "next period", now: func(r *StripeSubscriptionObject) { r.CurrentPeriodEnd = later.Unix() }, seats: 6, err: ErrSubscriptionChanged, stored: 5},
		{name: "period on the item only", now: func(r *StripeSubscriptionObject) {
			r.CurrentPeriodEnd, r.Items.Data[0].CurrentPeriodEnd = 0, r.CurrentPeriodEnd
		}, seats: 6, stored: 5},
		{name: "no amount for today was shown", now: func(r *StripeSubscriptionObject) { r.CurrentPeriodEnd = later.Unix() },
			seen: func(c *SeenSubscription) { c.PeriodEnd = nil }, seats: 6, stored: 5},
		{name: "only what is paid is stored", now: func(r *StripeSubscriptionObject) {
			r.Items.Data[0].Quantity, r.LatestInvoice = 3, &StripeInvoice{Status: "void"}
		}, seats: 6, err: ErrSubscriptionChanged, stored: 5},
		// The invoice of a renewal is a draft for about an hour.
		{name: "renewal not charged yet", now: func(r *StripeSubscriptionObject) {
			r.CurrentPeriodEnd, r.LatestInvoice = later.Unix(), &StripeInvoice{Status: "draft"}
		}, seen: func(c *SeenSubscription) { c.PeriodEnd = nil }, seats: 6, err: ErrPaymentDue, stored: 5},
		{name: "fewer seats while the renewal is not charged yet", now: func(r *StripeSubscriptionObject) {
			r.CurrentPeriodEnd, r.LatestInvoice = later.Unix(), &StripeInvoice{Status: "draft"}
		}, seen: func(c *SeenSubscription) { c.PeriodEnd = nil }, seats: 3, err: ErrPaymentDue, stored: 5},
		{name: "an open invoice comes first", now: func(r *StripeSubscriptionObject) {
			r.Items.Data[0].Quantity, r.LatestInvoice = 8, &StripeInvoice{Status: "open"}
		}, seats: 6, err: ErrPaymentDue, stored: 5},
		{name: "a scheduled change comes first", now: func(r *StripeSubscriptionObject) { r.Items.Data[0].Quantity, r.Schedule = 8, "sub_sched_7" },
			seats: 6, err: ErrSeatChangeScheduled, stored: 5},
		// Stripe would resume the renewal with the change.
		{name: "more seats without a renewal", shown: ending, seats: 6, err: ErrRenewalCanceled, stored: 5},
		{name: "fewer seats without a renewal", shown: ending, seats: 3, err: ErrRenewalCanceled, stored: 5},
		// In flexible billing mode Stripe sets only the date, and an employee can choose any date.
		{name: "only the date is set, not here yet", now: func(r *StripeSubscriptionObject) { r.CancelAt = end.Unix() },
			seats: 6, err: ErrSubscriptionChanged, stored: 5},
		{name: "only the date is set", shown: func(r *StripeSubscriptionObject) { r.CancelAt = end.Unix() }, seats: 6, err: ErrRenewalCanceled, stored: 5},
		{name: "ends with a later period", shown: func(r *StripeSubscriptionObject) { r.CancelAt = later.Unix() }, seats: 6, err: ErrRenewalCanceled, stored: 5, renews: true},
		{name: "renews again, event not here yet", shown: ending, now: func(r *StripeSubscriptionObject) { r.CancelAtPeriodEnd = false },
			seats: 6, err: ErrSubscriptionChanged, stored: 5},
		// The page asks again with the same number of seats. That never opens a Stripe page.
		{name: "asked again, renews now", shown: ending, now: func(r *StripeSubscriptionObject) { r.CancelAtPeriodEnd = false },
			seats: 5, err: ErrSubscriptionChanged, stored: 5},
		{name: "asked again, still no renewal", shown: ending, seats: 5, err: ErrRenewalCanceled, stored: 5},
		{name: "an open invoice comes before the renewal", shown: ending, now: func(r *StripeSubscriptionObject) { r.LatestInvoice = &StripeInvoice{Status: "open"} },
			seats: 6, err: ErrPaymentDue, stored: 5},
		{name: "a scheduled change comes before the renewal", shown: ending, now: func(r *StripeSubscriptionObject) { r.Schedule = "sub_sched_7" },
			seats: 6, err: ErrSeatChangeScheduled, stored: 5},
		{name: "the same number", seats: 5, err: ErrInvalidSeatCount, stored: 5},
	} {
		t.Run(test.name, func(t *testing.T) {
			stripe := &fakeStripeClient{portalURL: "https://confirm.example.test", remoteSub: business(5)}
			if test.shown != nil {
				test.shown(stripe.remoteSub)
			}
			s, repo := seatBilling(t, stripe)
			if err := s.applyStripeSubscriptionObject(ctx, 7, stripe.remoteSub, false); err != nil {
				t.Fatal(err)
			}
			snapshot, err := s.GetSubscriptionSnapshot(ctx, 7)
			if err != nil || snapshot.CurrentPeriodStart == nil || !snapshot.CurrentPeriodStart.Equal(start) {
				t.Fatalf("%v, period from %v", err, snapshot.CurrentPeriodStart)
			}
			// With a later end the page still says when the plan renews next.
			if ends := test.shown != nil && !test.renews; snapshot.CancelAtPeriodEnd != ends {
				t.Errorf("the page says cancelAtPeriodEnd %v", snapshot.CancelAtPeriodEnd)
			}
			req := seatRequest(stripe.remoteSub, test.seats)
			if test.seen != nil {
				test.seen(req.Current)
			}
			if test.now != nil {
				test.now(stripe.remoteSub)
			}
			link, err := s.CreateSeatChangeSession(ctx, 7, req)
			if !errors.Is(err, test.err) || (err == nil) != (link != "") || (err != nil && stripe.subscriptionUpdate.Quantity != 0) {
				t.Fatalf("%q %v %+v", link, err, stripe.subscriptionUpdate)
			}
			interval := "month"
			if test.interval != "" {
				interval = test.interval
			}
			sub := repo.subsByTenant[7]
			if sub.SeatLimit != test.stored || sub.BillingInterval != interval {
				t.Errorf("stored %d seats per %s", sub.SeatLimit, sub.BillingInterval)
			}
			if test.err != ErrSubscriptionChanged || stripe.remoteSub.LatestInvoice != nil {
				return
			}
			if sub.CancelAtPeriodEnd != stripe.remoteSub.endsWithPeriod() {
				t.Errorf("stored cancelAtPeriodEnd %v", sub.CancelAtPeriodEnd)
			}
			// The page reads the plan again, and the customer confirms the new numbers.
			if stripe.remoteSub.setToEnd() {
				if _, err := s.CreateSeatChangeSession(ctx, 7, seatRequest(stripe.remoteSub, 9)); !errors.Is(err, ErrRenewalCanceled) {
					t.Errorf("after the refusal: %v", err)
				}
				return
			}
			if _, err := s.CreateSeatChangeSession(ctx, 7, seatRequest(stripe.remoteSub, 9)); err != nil || stripe.subscriptionUpdate.Quantity != 9 {
				t.Errorf("after the refusal: %v %+v", err, stripe.subscriptionUpdate)
			}
		})
	}

	// Below the included seats Stripe can hold any quantity.
	stripe := &fakeStripeClient{portalURL: "https://confirm.example.test", remoteSub: business(1)}
	s, _ := seatBilling(t, stripe)
	if err := s.applyStripeSubscriptionObject(ctx, 7, stripe.remoteSub, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateSeatChangeSession(ctx, 7, seatRequest(stripe.remoteSub, 3)); !errors.Is(err, ErrInvalidSeatCount) {
		t.Errorf("3 seats instead of quantity 1: %v", err)
	}
	if _, err := s.CreateSeatChangeSession(ctx, 7, seatRequest(stripe.remoteSub, 4)); err != nil {
		t.Errorf("4 seats instead of quantity 1: %v", err)
	}
	stripe.readErr = errors.New("stripe is down")
	if _, err := s.CreateSeatChangeSession(ctx, 7, seatRequest(stripe.remoteSub, 5)); !errors.Is(err, ErrStripeUnreadable) {
		t.Errorf("without an answer of Stripe: %v", err)
	}
}

func TestAnEventThatIsStoredMeanwhileStays(t *testing.T) {
	ctx := context.Background()
	for _, test := range []struct {
		name      string
		event     bool
		updateErr error
		stored    int
	}{
		{name: "nothing else is stored", stored: 8},
		{name: "a newer event is stored while Stripe answers", event: true, stored: 9},
		{name: "the database fails", updateErr: errors.New("database is down"), stored: 5},
	} {
		t.Run(test.name, func(t *testing.T) {
			shown := remoteSeats("price_business", 5)
			stripe := &fakeStripeClient{portalURL: "https://confirm.example.test", remoteSub: remoteSeats("price_business", 8)}
			s, repo := seatBilling(t, stripe)
			if err := s.applyStripeSubscriptionObject(ctx, 7, shown, false); err != nil {
				t.Fatal(err)
			}
			repo.updateErr = test.updateErr
			if test.event {
				stripe.onRead = func() {
					if err := s.applyStripeSubscriptionObject(ctx, 7, remoteSeats("price_business", 9), false); err != nil {
						t.Fatal(err)
					}
					repo.subsByTenant[7].UpdatedAt = time.Now()
				}
			}
			if _, err := s.CreateSeatChangeSession(ctx, 7, seatRequest(shown, 6)); !errors.Is(err, ErrSubscriptionChanged) {
				t.Fatalf("got %v", err)
			}
			if seats := repo.subsByTenant[7].SeatLimit; seats != test.stored || stripe.subscriptionUpdate.Quantity != 0 {
				t.Errorf("stored %d seats, want %d; %+v", seats, test.stored, stripe.subscriptionUpdate)
			}
		})
	}
}

func TestOnlyAPaidPeriodHasAStart(t *testing.T) {
	s, repo := seatBilling(t, &fakeStripeClient{})
	now := time.Now()
	repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodeFree, Status: "free", CurrentPeriodStart: &now}
	if snapshot, err := s.GetSubscriptionSnapshot(context.Background(), 7); err != nil || snapshot.CurrentPeriodStart != nil {
		t.Errorf("Free: %v %v", snapshot.CurrentPeriodStart, err)
	}
}

func TestStripeSeatRequests(t *testing.T) {
	var form url.Values
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			if r.URL.Query().Get("expand[]") != "latest_invoice" {
				t.Errorf("read without the invoice: %s", r.URL.RawQuery)
			}
			_, _ = w.Write([]byte(`{"id":"sub_7","status":"active","cancel_at_period_end":false,"cancel_at":1800766800,"latest_invoice":{"id":"in_7","status":"open"},"schedule":null,"items":{"data":[{"id":"si_7","quantity":4,"price":{"id":"price_business"}}]}}`))
			return
		}
		if err := r.ParseForm(); err != nil || r.URL.Path != "/v1/billing_portal/sessions" {
			t.Errorf("%s %v", r.URL.Path, err)
		}
		form = r.PostForm
		_, _ = w.Write([]byte(`{"id":"bps_7","url":"https://confirm.example.test"}`))
	}))
	defer server.Close()
	client := NewHTTPStripeClient("sk_test_local", server.URL)
	sub, err := client.GetSubscription(context.Background(), "sub_7")
	if err != nil || sub.Schedule != "" || len(sub.Items.Data) != 1 || sub.Items.Data[0].ID != "si_7" || sub.paid() || !sub.setToEnd() {
		t.Fatalf("%v %+v", err, sub)
	}
	session, err := client.CreateSubscriptionUpdateSession(context.Background(), StripeSubscriptionUpdateRequest{
		CustomerID: "cus_7", SubscriptionID: "sub_7", ItemID: "si_7", Quantity: 5, ReturnURL: "https://portal.example.test"})
	if err != nil || session.URL != "https://confirm.example.test" {
		t.Fatalf("%v %+v", err, session)
	}
	for key, want := range map[string]string{
		"customer": "cus_7", "return_url": "https://portal.example.test", "flow_data[type]": "subscription_update_confirm",
		"flow_data[subscription_update_confirm][subscription]":       "sub_7",
		"flow_data[subscription_update_confirm][items][0][id]":       "si_7",
		"flow_data[subscription_update_confirm][items][0][quantity]": "5",
	} {
		if form.Get(key) != want {
			t.Errorf("%s = %q, want %q", key, form.Get(key), want)
		}
	}
	if len(form) != 6 {
		t.Errorf("unexpected fields: %v", form)
	}

	if _, err := client.CreateSubscriptionUpdateSession(context.Background(), StripeSubscriptionUpdateRequest{
		CustomerID: "cus_7", SubscriptionID: "sub_7", ItemID: "si_7", PriceID: "price_business", Quantity: 3, CompletedURL: "https://done.example.test", Configuration: "bpc_pro"}); err != nil {
		t.Fatal(err)
	}
	if form.Get("flow_data[subscription_update_confirm][items][0][price]") != "price_business" ||
		form.Get("flow_data[after_completion][type]") != "redirect" ||
		form.Get("flow_data[after_completion][redirect][return_url]") != "https://done.example.test" {
		t.Errorf("plan change: %v", form)
	}
	if form.Get("configuration") != "bpc_pro" {
		t.Errorf("plan change without its configuration: %v", form)
	}

	for _, configuration := range []string{"", "bpc_pro"} {
		if _, err := client.CreateBillingPortalSession(context.Background(), "cus_7", "https://portal.example.test", configuration); err != nil {
			t.Fatal(err)
		}
		if form.Has("configuration") != (configuration != "") || form.Get("configuration") != configuration || form.Get("customer") != "cus_7" {
			t.Errorf("portal with %q: %v", configuration, form)
		}
	}
}

// Stripe sends events in the API version of the account, where the period is on the item.
func TestSubscriptionEventWithThePeriodOnTheItem(t *testing.T) {
	s, repo := seatBilling(t, &fakeStripeClient{})
	var event StripeSubscriptionObject
	if err := json.Unmarshal([]byte(`{"id":"sub_7","customer":"cus_7","status":"active","cancel_at":1800766800,"metadata":{"tenant_id":"7"},"items":{"data":[{"id":"si_7","quantity":5,"current_period_start":1798088400,"current_period_end":1800766800,"price":{"id":"price_business","recurring":{"interval":"month"}}}]}}`), &event); err != nil {
		t.Fatal(err)
	}
	if err := s.handleSubscriptionUpdated(context.Background(), &event, false); err != nil {
		t.Fatal(err)
	}
	sub := repo.subsByTenant[7]
	if !sub.CancelAtPeriodEnd {
		t.Error("the date on which the subscription ends was not stored")
	}
	if sub.SeatLimit != 5 || sub.CurrentPeriodStart == nil || sub.CurrentPeriodStart.Unix() != 1798088400 || sub.CurrentPeriodEnd == nil || sub.CurrentPeriodEnd.Unix() != 1800766800 {
		t.Errorf("stored %d seats from %v to %v", sub.SeatLimit, sub.CurrentPeriodStart, sub.CurrentPeriodEnd)
	}
}

// Stripe does not keep the order of its events, so the stored seats follow the current subscription.
func TestLateSubscriptionEventKeepsTheCurrentSeats(t *testing.T) {
	ctx := context.Background()
	stripe := &fakeStripeClient{remoteSub: remoteSeats("price_business", 3)}
	s, repo := seatBilling(t, stripe)
	s.cfg.Billing.StripeWebhookSecret = "whsec_test"
	send := func(id, kind string) error {
		payload := []byte(`{"id":"` + id + `","type":"customer.subscription.` + kind + `","data":{"object":{"id":"sub_7","customer":"cus_7","status":"active","metadata":{"tenant_id":"7"},"items":{"data":[{"id":"si_7","quantity":5,"price":{"id":"price_business"}}]}}}}`)
		return s.HandleStripeWebhook(ctx, payload, signStripePayloadForTest(payload, "whsec_test", time.Now().Unix()))
	}
	stripe.remoteSub.Metadata = map[string]string{"tenant_id": "7"}
	if err := send("evt_late", "updated"); err != nil || repo.subsByTenant[7].SeatLimit != 3 {
		t.Fatalf("a late event: %v %+v", err, repo.subsByTenant[7])
	}

	// Stripe sends the event again when its subscription could not be read.
	stripe.readErr = errors.New("stripe is not reachable")
	if err := send("evt_retry", "updated"); err == nil {
		t.Fatal("the event counts as handled although the subscription could not be read")
	}
	stripe.readErr = nil
	stripe.remoteSub.Items.Data[0].Quantity = 6
	if err := send("evt_retry", "updated"); err != nil || repo.subsByTenant[7].SeatLimit != 6 {
		t.Fatalf("the same event again: %v %+v", err, repo.subsByTenant[7])
	}

	stripe.remoteSub.Status = "canceled"
	if err := send("evt_after_the_end", "updated"); err != nil || repo.subsByTenant[7].Status != "canceled" {
		t.Fatalf("a late event after the end: %v %+v", err, repo.subsByTenant[7])
	}
}

func TestOnlyProStartsWithATrial(t *testing.T) {
	stripe := &fakeStripeClient{}
	s, repo := seatBilling(t, stripe)
	s.cfg.Billing.DefaultTrialDays = 14
	for plan, days := range map[string]int{PlanCodePro: 14, PlanCodeBusiness: 0} {
		repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodeFree, Status: "free", StripeCustomerID: "cus_7"}
		if _, err := s.CreateCheckoutSession(context.Background(), 7, CheckoutSessionRequest{PlanCode: plan}); err != nil {
			t.Fatal(err)
		}
		if stripe.checkout.TrialPeriodDays != days {
			t.Errorf("%s: a trial of %d days, want %d", plan, stripe.checkout.TrialPeriodDays, days)
		}
	}
}
