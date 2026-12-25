package services

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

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
			req: CheckoutSessionRequest{PlanCode: "pro"}, err: ErrBusinessPlanActive},
		{name: "business to yearly pro", status: "active", price: "price_business", interval: "month", seats: 3,
			req: CheckoutSessionRequest{PlanCode: "pro", Interval: "year"}, err: ErrBusinessPlanActive},
		{name: "business with a scheduled change to pro", status: "active", price: "price_business", interval: "month", seats: 3, schedule: "sub_sched_7",
			req: CheckoutSessionRequest{PlanCode: "pro"}, err: ErrBusinessPlanActive},
		{name: "business with a scheduled change and an unpaid invoice to pro", status: "active", price: "price_business", interval: "month", seats: 3, schedule: "sub_sched_7", invoice: "open",
			req: CheckoutSessionRequest{PlanCode: "pro"}, err: ErrPaymentDue},
		{name: "pro at an earlier price to yearly", status: "active", price: "price_retired", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "pro", Interval: "year"}, link: confirm},
		{name: "past due business to pro", status: "past_due", price: "price_business", interval: "month", seats: 3,
			req: CheckoutSessionRequest{PlanCode: "pro"}, err: ErrPaymentDue},
		{name: "ended business to pro", status: "canceled", price: "price_business", interval: "month", seats: 3,
			req: CheckoutSessionRequest{PlanCode: "pro"}, link: checkout},
		{name: "monthly pro to yearly", status: "active", price: "price_pro", interval: "month", seats: 1,
			req: CheckoutSessionRequest{PlanCode: "pro", Interval: "year"}, link: confirm},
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
			if test.req.PlanCode == PlanCodePro {
				want.Configuration = "bpc_pro"
			}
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

// Stripe has no subscription any more, so the stored one decides.
func TestCheckoutAfterBusiness(t *testing.T) {
	now := time.Now().UTC()
	for _, test := range []struct {
		name, plan, status, stripeID string
		periodEnd                    time.Time
		err, businessErr             error
	}{
		{"canceled within the paid period", "business", "canceled", "sub_7", now.Add(time.Hour), ErrBusinessPlanActive, ErrBusinessPlanActive},
		{"paid period over", "business", "canceled", "sub_7", now.Add(-time.Hour), nil, nil},
		{"ended within the paid period, event not here yet", "business", "active", "sub_7", now.Add(time.Hour), ErrBusinessPlanActive, ErrBusinessPlanActive},
		{"paid period over, event not here yet", "business", "active", "sub_7", now.Add(-time.Hour), nil, nil},
		{"Business without a stripe subscription", "business", "active", "", now.Add(-time.Hour), ErrBusinessPlanActive, nil},
		{"canceled Pro", "pro", "canceled", "sub_7", now.Add(time.Hour), nil, nil},
	} {
		for planCode, want := range map[string]error{PlanCodePro: test.err, PlanCodeBusiness: test.businessErr} {
			t.Run(test.name+" to "+planCode, func(t *testing.T) {
				stripe := &fakeStripeClient{checkoutURL: "https://checkout.example.test"}
				s, repo := seatBilling(t, stripe)
				s.cfg.Billing.DefaultTrialDays = 14
				repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: test.plan, Status: test.status, CurrentPeriodEnd: &test.periodEnd,
					StripeCustomerID: "cus_7", StripeSubscriptionID: test.stripeID}
				_, err := s.CreateCheckoutSession(context.Background(), 7, CheckoutSessionRequest{PlanCode: planCode})
				if !errors.Is(err, want) || (stripe.checkout.PriceID == "") != (want != nil) {
					t.Fatalf("got %v, checkout %+v", err, stripe.checkout)
				}
				if stripe.checkout.TrialPeriodDays != 0 {
					t.Errorf("a customer who had a plan gets a trial of %d days", stripe.checkout.TrialPeriodDays)
				}
			})
		}
	}
}

func TestThePlanOfARunningSubscription(t *testing.T) {
	for _, test := range []struct {
		name, stored string
		prices       []string
		business     bool
	}{
		{"pro", "pro", []string{"price_pro"}, false},
		{"business", "business", []string{"price_business_year"}, true},
		{"upgrade that is not stored yet", "pro", []string{"price_business"}, true},
		{"earlier price of Pro", "pro", []string{"price_retired"}, false},
		{"earlier price of Business", "business", []string{"price_retired"}, true},
		{"Business as the second item", "pro", []string{"price_pro", "price_business"}, true},
		{"Business after an unknown item", "pro", []string{"price_retired", "price_business"}, true},
		{"unknown second item", "business", []string{"price_pro", "price_retired"}, true},
		{"price without an ID", "business", []string{""}, true},
		{"no item", "business", nil, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			s, _ := seatBilling(t, &fakeStripeClient{})
			remote := &StripeSubscriptionObject{ID: "sub_7", Status: "active"}
			for _, price := range test.prices {
				remote.Items.Data = append(remote.Items.Data, remoteSeats(price, 1).Items.Data...)
			}
			if got, err := s.runsBusiness(context.Background(), &models.Subscription{PlanCode: test.stored}, remote); got != test.business || err != nil {
				t.Errorf("got %v, %v", got, err)
			}
		})
	}
}

func TestOnlyAProCustomerGetsThePortalWithProPrices(t *testing.T) {
	for _, test := range []struct {
		name, plan string
		prices     []string
		readErr    error
		want       string
	}{
		{"pro", "pro", []string{"price_pro"}, nil, "bpc_pro"},
		{"yearly pro", "pro", []string{"price_pro_year"}, nil, "bpc_pro"},
		{"earlier price of Pro", "pro", []string{"price_retired"}, nil, "bpc_pro"},
		{"business", "business", []string{"price_business"}, nil, ""},
		{"upgrade that is not stored yet", "pro", []string{"price_business"}, nil, ""},
		{"Business next to Pro", "pro", []string{"price_pro", "price_business"}, nil, ""},
		{"another subscription at an unknown price", "pro", []string{"price_pro", "price_retired"}, nil, ""},
		{"no running subscription", "pro", nil, nil, ""},
		{"stripe cannot be read", "pro", []string{"price_pro"}, errors.New("stripe is down"), ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			stripe := &fakeStripeClient{portalURL: "https://portal.example.test", readErr: test.readErr}
			for i, price := range test.prices {
				remote := remoteSeats(price, 1)
				remote.ID = []string{"sub_7", "sub_8"}[i]
				stripe.subs = append(stripe.subs, *remote)
			}
			s, repo := seatBilling(t, stripe)
			repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: test.plan, Status: "active", StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_7"}
			if link, err := s.CreatePortalSession(context.Background(), 7, ""); link == "" || err != nil {
				t.Fatalf("got %q, %v", link, err)
			}
			if !slices.Equal(stripe.portalConfigurations, []string{test.want}) {
				t.Errorf("got %q, want %q", stripe.portalConfigurations, test.want)
			}
			if left := time.Until(stripe.listDeadline); test.plan == "pro" && (left <= 0 || left > portalConfigurationTimeout) {
				t.Errorf("Stripe has %s to answer", left)
			}
		})
	}
}

// A wrong STRIPE_PORTAL_CONFIGURATION_PRO must not lock Pro customers out of their billing page.
func TestRefusedPortalConfiguration(t *testing.T) {
	stripe := &fakeStripeClient{portalURL: "https://portal.example.test", refused: "bpc_pro", refusal: &StripeError{Status: 400, Message: "No such configuration"}, subs: []StripeSubscriptionObject{*remoteSeats("price_pro", 1)}}
	s, repo := seatBilling(t, stripe)
	repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: "pro", Status: "active", StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_7"}
	logged := captureLog(t)
	for name, open := range map[string]func() (string, error){
		"billing page": func() (string, error) { return s.CreatePortalSession(context.Background(), 7, "") },
		"interval": func() (string, error) {
			return s.CreateCheckoutSession(context.Background(), 7, CheckoutSessionRequest{PlanCode: "pro", Interval: "year"})
		},
	} {
		stripe.portalConfigurations = nil
		logged.Reset()
		if link, err := open(); link == "" || err != nil {
			t.Fatalf("%s: got %q, %v", name, link, err)
		}
		if !slices.Equal(stripe.portalConfigurations, []string{"bpc_pro", ""}) || !strings.Contains(logged.String(), "ERROR billing: stripe refused a page with the portal configuration bpc_pro") {
			t.Errorf("%s: pages %q, log %q", name, stripe.portalConfigurations, logged)
		}
	}
}

// Another try would not help, or would add to the load.
func TestOnlyARefusedPortalConfigurationIsReplaced(t *testing.T) {
	for _, test := range []struct {
		name  string
		err   error
		pages int
	}{
		{"bad request", &StripeError{Status: 400}, 2},
		{"not found", &StripeError{Status: 404}, 2},
		{"wrong key", &StripeError{Status: 401}, 1},
		{"too many requests", &StripeError{Status: 429}, 1},
		{"stripe is down", &StripeError{Status: 503}, 1},
		{"timeout", context.DeadlineExceeded, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			pages := 0
			_, err := openPortal("bpc_pro", func(string) (*StripePortalSessionResponse, error) {
				pages++
				return nil, test.err
			})
			if pages != test.pages || !errors.Is(err, test.err) {
				t.Errorf("%d pages, %v", pages, err)
			}
		})
	}
}

// Without the plans nobody can tell whether Business is running.
func TestCheckoutStopsWhenThePlansCannotBeRead(t *testing.T) {
	stripe := &fakeStripeClient{portalURL: "https://portal.example.test", subs: []StripeSubscriptionObject{*remoteSeats("price_business", 3)}}
	s, repo := seatBilling(t, stripe)
	repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: "pro", Status: "active", StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_7"}
	repo.priceErr = errors.New("database is down")
	if link, err := s.CreateCheckoutSession(context.Background(), 7, CheckoutSessionRequest{PlanCode: "pro"}); !errors.Is(err, repo.priceErr) || len(stripe.portalConfigurations) != 0 {
		t.Errorf("checkout: got %q, %v", link, err)
	}
	if _, err := s.CreatePortalSession(context.Background(), 7, ""); err != nil || !slices.Equal(stripe.portalConfigurations, []string{""}) {
		t.Errorf("billing page: %q, %v", stripe.portalConfigurations, err)
	}
	if err := s.applyStripeSubscriptionObject(context.Background(), 7, remoteSeats("price_business", 3), false); !errors.Is(err, repo.priceErr) || repo.subsByTenant[7].PlanCode != "pro" {
		t.Errorf("event: %v, plan %s", err, repo.subsByTenant[7].PlanCode)
	}
}

// The metadata of a subscription names the plan of its first checkout, also after an upgrade.
func TestAStoredSubscriptionKeepsItsPlanAtAnEarlierPrice(t *testing.T) {
	for _, test := range []struct{ name, storedID, stored, metadata, want string }{
		{"upgraded from Pro", "sub_7", "business", "pro", "business"},
		{"Pro", "sub_7", "pro", "pro", "pro"},
		{"new subscription", "", "free", "business", "business"},
		{"stored without a paid plan", "sub_7", "free", "business", "business"},
		{"new subscription after Business", "sub_old", "business", "pro", "pro"},
	} {
		t.Run(test.name, func(t *testing.T) {
			s, repo := seatBilling(t, &fakeStripeClient{})
			repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: test.stored, Status: "active", StripeCustomerID: "cus_7", StripeSubscriptionID: test.storedID}
			remote := remoteSeats("price_retired", 5)
			remote.Metadata = map[string]string{"plan_code": test.metadata}
			if err := s.applyStripeSubscriptionObject(context.Background(), 7, remote, false); err != nil {
				t.Fatal(err)
			}
			seats := map[string]int{"pro": 1, "business": 5}[test.want]
			if got := repo.subsByTenant[7]; got.PlanCode != test.want || got.SeatLimit != seats {
				t.Errorf("got %s with %d seats, want %s with %d", got.PlanCode, got.SeatLimit, test.want, seats)
			}
		})
	}
}

func TestAChangeFromBusinessToProIsLogged(t *testing.T) {
	now := time.Now().UTC()
	for _, test := range []struct {
		name, stored, storedID, price string
		periodEnd                     time.Time
		logged                        bool
	}{
		{"within the paid period", "business", "sub_7", "price_pro_year", now.Add(time.Hour), true},
		{"at the renewal", "business", "sub_7", "price_pro", now.Add(-time.Hour), true},
		{"new subscription within the paid period", "business", "sub_old", "price_pro", now.Add(time.Hour), true},
		{"new subscription after the paid period", "business", "sub_old", "price_pro", now.Add(-time.Hour), false},
		{"still Business", "business", "sub_7", "price_business_year", now.Add(time.Hour), false},
		{"earlier price of Business", "business", "sub_7", "price_retired", now.Add(-time.Hour), false},
		{"Pro to yearly Pro", "pro", "sub_7", "price_pro_year", now.Add(time.Hour), false},
	} {
		t.Run(test.name, func(t *testing.T) {
			s, repo := seatBilling(t, &fakeStripeClient{})
			repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: test.stored, Status: "canceled", CurrentPeriodEnd: &test.periodEnd,
				StripeCustomerID: "cus_7", StripeSubscriptionID: test.storedID}
			remote := remoteSeats(test.price, 3)
			remote.Metadata = map[string]string{"plan_code": "pro"}
			logged := captureLog(t)
			if err := s.applyStripeSubscriptionObject(context.Background(), 7, remote, false); err != nil {
				t.Fatal(err)
			}
			if got := strings.Contains(logged.String(), "ERROR billing: tenant 7 changed from Business to Pro"); got != test.logged {
				t.Errorf("log %q", logged)
			}
		})
	}
}

// The first event arrives when Stripe has changed the subscription to Business and back.
func TestAChangeBackToProBeforeTheFirstEventIsLogged(t *testing.T) {
	for _, test := range []struct {
		sentID, sent, latest string
		times                int
	}{
		{"sub_7", "price_business", "price_pro_year", 1},
		{"sub_old", "price_business", "price_pro", 0},
		{"sub_7", "price_business", "price_business", 0},
		{"sub_7", "price_pro", "price_business", 0},
		{"sub_7", "price_pro", "price_pro", 0},
	} {
		s, repo := seatBilling(t, &fakeStripeClient{subs: []StripeSubscriptionObject{*remoteSeats(test.latest, 1)}})
		repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: "pro", Status: "active", StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_7"}
		logged := captureLog(t)
		for range 2 { // Stripe can send an event twice.
			if err := sendSubscriptionEvent(s, test.sentID, test.sent); err != nil {
				t.Fatal(err)
			}
		}
		if got := strings.Count(logged.String(), "ERROR billing: stripe subscription sub_7 changed from Business to Pro"); got != test.times {
			t.Errorf("%s %s, then %s: log %q", test.sentID, test.sent, test.latest, logged)
		}
	}
}

func sendSubscriptionEvent(s *billingService, id, price string) error {
	return sendStripeEvent(s, "customer.subscription.updated", fmt.Sprintf(`{"id":%q,"customer":"cus_7","items":{"data":[{"price":{"id":%q}}]}}`, id, price))
}

func sendStripeEvent(s *billingService, kind, object string) error {
	s.cfg.Billing.StripeWebhookSecret = "whsec_test"
	payload := fmt.Appendf(nil, `{"id":"evt_1","type":%q,"data":{"object":%s}}`, kind, object)
	return s.HandleStripeWebhook(context.Background(), payload, signStripePayloadForTest(payload, "whsec_test", time.Now().Unix()))
}

func TestAPaidEventIsNotLostWhenThePlansCannotBeRead(t *testing.T) {
	for kind, object := range map[string]string{
		"customer.subscription.updated": `{"id":"sub_7","customer":"cus_7"}`,
		"invoice.paid":                  `{"id":"in_7","customer":"cus_7","subscription":"sub_7"}`,
		"checkout.session.completed":    `{"id":"cs_7","customer":"cus_7","subscription":"sub_7","client_reference_id":"7"}`,
	} {
		t.Run(kind, func(t *testing.T) {
			s, repo := seatBilling(t, &fakeStripeClient{subs: []StripeSubscriptionObject{*remoteSeats("price_business", 3)}})
			repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: "free", Status: "free", StripeCustomerID: "cus_7"}
			repo.priceErr = errors.New("database is down")
			if err := sendStripeEvent(s, kind, object); !errors.Is(err, repo.priceErr) {
				t.Fatalf("Stripe must send the event again, got %v", err)
			}
			repo.priceErr = nil
			if err := sendStripeEvent(s, kind, object); err != nil || repo.subsByTenant[7].PlanCode != "business" {
				t.Fatalf("%v, plan %s", err, repo.subsByTenant[7].PlanCode)
			}
		})
	}
}

// The invoice of the last change was voided, so a person has to set the subscription back first.
func TestNoChangeOnTopOfAnUnpaidOne(t *testing.T) {
	for _, test := range []struct {
		name, stored, storedInterval string
		storedSeats                  int
		price, interval              string
		seats                        int
		invoice                      string
		refused                      bool
	}{
		{"upgrade", "pro", "month", 1, "price_business", "month", 3, "void", true},
		{"seats", "business", "month", 3, "price_business", "month", 10, "void", true},
		{"interval", "business", "month", 3, "price_business_year", "year", 3, "void", true},
		{"down to Pro", "business", "month", 3, "price_pro", "month", 1, "void", true},
		{"nothing changed", "business", "month", 3, "price_business", "month", 3, "void", false},
		{"fewer seats", "business", "month", 5, "price_business", "month", 3, "void", false},
		{"interval not stored", "business", "", 3, "price_business_year", "year", 3, "void", false},
		{"earlier price", "business", "month", 3, "price_retired", "month", 3, "void", false},
		{"paid upgrade, event not here yet", "pro", "month", 1, "price_business", "month", 3, "paid", false},
		{"paid seats, event not here yet", "business", "month", 3, "price_business", "month", 10, "paid", false},
	} {
		t.Run(test.name, func(t *testing.T) {
			remote := remoteSeats(test.price, test.seats)
			remote.Items.Data[0].Price.Recurring.Interval = test.interval
			remote.LatestInvoice = &StripeInvoice{Status: test.invoice}
			stripe := &fakeStripeClient{portalURL: "https://portal.example.test", remoteSub: remote, subs: []StripeSubscriptionObject{*remote}}
			s, repo := seatBilling(t, stripe)
			repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: test.stored, Status: "active", BillingInterval: test.storedInterval, SeatLimit: test.storedSeats,
				StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_7"}
			logged := captureLog(t)
			steps := map[string]func() error{
				"checkout": func() error {
					_, err := s.CreateCheckoutSession(context.Background(), 7, CheckoutSessionRequest{PlanCode: "business", Interval: "year", Quantity: 4})
					return err
				},
				"back to pro": func() error {
					_, err := s.CreateCheckoutSession(context.Background(), 7, CheckoutSessionRequest{PlanCode: "pro"})
					if errors.Is(err, ErrBusinessPlanActive) {
						return nil
					}
					return err
				},
			}
			if test.stored == PlanCodeBusiness && test.price != "price_retired" {
				steps["seats"] = func() error {
					_, err := s.CreateSeatChangeSession(context.Background(), 7, seatRequest(remote, 4))
					return err
				}
			}
			for name, step := range steps {
				logged.Reset()
				err := step()
				if errors.Is(err, ErrPaymentDue) != test.refused || !test.refused && err != nil {
					t.Errorf("%s: %v", name, err)
				}
				if strings.Contains(logged.String(), "ERROR billing: stripe subscription sub_7 of tenant 7 holds a change") != test.refused {
					t.Errorf("%s: log %q", name, logged)
				}
			}
			// The customer can still cancel the renewal.
			if _, err := s.CreatePortalSession(context.Background(), 7, ""); err != nil {
				t.Errorf("billing page: %v", err)
			}
		})
	}
}
