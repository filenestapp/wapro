package services

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

const checkoutPage, confirmPage = "https://checkout.example.test", "https://confirm.example.test"

func customerSubscription(id, status, price string, created int64) StripeSubscriptionObject {
	sub := remoteSeats(price, 1)
	sub.ID, sub.Status, sub.Created = id, status, created
	sub.Metadata = map[string]string{"tenant_id": "7"}
	return *sub
}

func TestNewCheckoutClosesEarlierPages(t *testing.T) {
	ctx := context.Background()
	stripe := &fakeStripeClient{checkoutURL: checkoutPage, portalURL: confirmPage,
		open: []StripeCheckoutSessionResponse{{ID: "cs_old_1", Created: 10}, {ID: "cs_old_2", Created: 20}}}
	s, _ := seatBilling(t, stripe)
	link, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business"})
	if err != nil || link != checkoutPage || len(stripe.open) != 1 || stripe.open[0].ID != "cs_test_1" {
		t.Fatalf("%q %v, open %+v", link, err, stripe.open)
	}

	// A page that stays open could still be paid, so no other link is given out.
	stripe.open = []StripeCheckoutSessionResponse{{ID: "cs_old_3", Created: 30}}
	stripe.onExpire = func(string) error { return errors.New("stripe is down") }
	if link, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business"}); err == nil {
		t.Fatalf("got %q although the earlier page is open", link)
	}
}

// The customer pays on the earlier page, and no Stripe event has arrived here yet.
func TestCheckoutAfterAnUnreportedPayment(t *testing.T) {
	ctx := context.Background()
	pro := customerSubscription("sub_first", "active", "price_pro", 10)

	t.Run("before the request", func(t *testing.T) {
		stripe := &fakeStripeClient{checkoutURL: checkoutPage, portalURL: confirmPage, subs: []StripeSubscriptionObject{pro}}
		s, _ := seatBilling(t, stripe)
		link, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business"})
		if err != nil || link != confirmPage || stripe.checkout.PriceID != "" || stripe.subscriptionUpdate.SubscriptionID != "sub_first" {
			t.Fatalf("%q %v %+v", link, err, stripe.subscriptionUpdate)
		}
	})
	t.Run("while the earlier page is closed", func(t *testing.T) {
		stripe := &fakeStripeClient{checkoutURL: checkoutPage, portalURL: confirmPage,
			open: []StripeCheckoutSessionResponse{{ID: "cs_old", Created: 10}}}
		stripe.onExpire = func(id string) error {
			if id != "cs_old" {
				return nil
			}
			stripe.subs = []StripeSubscriptionObject{pro}
			stripe.open = slices.DeleteFunc(stripe.open, func(s StripeCheckoutSessionResponse) bool { return s.ID == "cs_old" })
			return errors.New("this checkout is complete")
		}
		s, _ := seatBilling(t, stripe)
		link, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business"})
		if err != nil || link != confirmPage || len(stripe.open) != 0 {
			t.Fatalf("%q %v, open %+v", link, err, stripe.open)
		}
	})
}

// stripeServer holds the customers and checkouts of a small Stripe. Its delays let requests overlap.
type stripeServer struct {
	sync.Mutex
	customers map[string]string
	running   map[string]bool
	sessions  []StripeCheckoutSessionResponse
	closed    map[string]bool
	conflicts int
}

func (s *stripeServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch {
	case r.URL.Path == "/v1/customers":
		key := r.Header.Get("Idempotency-Key")
		s.Lock()
		if s.running[key] {
			s.conflicts++
			s.Unlock()
			w.WriteHeader(http.StatusConflict)
			fmt.Fprint(w, `{"error":{"code":"idempotency_key_in_use","message":"in use"}}`)
			return
		}
		if s.customers[key] == "" {
			s.customers[key] = fmt.Sprintf("cus_%d", len(s.customers)+1)
		}
		id := s.customers[key]
		s.running[key] = true
		s.Unlock()
		time.Sleep(50 * time.Millisecond)
		s.Lock()
		s.running[key] = false
		s.Unlock()
		fmt.Fprintf(w, `{"id":%q}`, id)
	case r.URL.Path == "/v1/subscriptions":
		fmt.Fprint(w, `{"data":[]}`)
	case r.URL.Path == "/v1/checkout/sessions" && r.Method == http.MethodPost:
		s.Lock()
		id := fmt.Sprintf("cs_%d", len(s.sessions)+1)
		session := StripeCheckoutSessionResponse{ID: id, URL: checkoutPage + "/" + id, Created: 100}
		s.sessions = append(s.sessions, session)
		s.Unlock()
		time.Sleep(20 * time.Millisecond)
		fmt.Fprintf(w, `{"id":%q,"url":%q,"mode":"subscription","created":100}`, id, session.URL)
	case r.URL.Path == "/v1/checkout/sessions":
		if r.URL.Query().Get("status") != "open" || r.URL.Query().Get("customer") != "cus_1" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		fmt.Fprint(w, `{"data":[{"id":"cs_setup","mode":"setup","created":900}`)
		s.Lock()
		defer s.Unlock()
		for _, session := range s.sessions {
			if !s.closed[session.ID] {
				fmt.Fprintf(w, `,{"id":%q,"url":%q,"mode":"subscription","created":100}`, session.ID, session.URL)
			}
		}
		fmt.Fprint(w, `]}`)
	default:
		var id string
		if _, err := fmt.Sscanf(r.URL.Path, "/v1/checkout/sessions/%s", &id); err != nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		id = id[:len(id)-len("/expire")]
		s.Lock()
		defer s.Unlock()
		if s.closed[id] {
			w.WriteHeader(http.StatusBadRequest)
			fmt.Fprint(w, `{"error":{"message":"only open sessions can expire"}}`)
			return
		}
		s.closed[id] = true
		fmt.Fprintf(w, `{"id":%q}`, id)
	}
}

func TestCheckoutsAtTheSameTimeLeaveOnePage(t *testing.T) {
	remote := &stripeServer{customers: map[string]string{}, running: map[string]bool{}, closed: map[string]bool{}}
	server := httptest.NewServer(remote)
	defer server.Close()
	client := NewHTTPStripeClient("sk_test_local", server.URL)
	ctx := context.Background()

	var wg sync.WaitGroup
	links := make([]string, 4)
	for i := range links {
		wg.Go(func() {
			// Each request has its own copy of the workspace, as separate server processes do.
			s, _ := seatBilling(t, &fakeStripeClient{})
			s.stripeClient = client
			s.tenantRepo = &fakeTenantRepo{tenants: map[uint]*models.Tenant{7: {BaseModel: models.BaseModel{ID: 7}, Name: "Acme", IsActive: true}}}
			link, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business"})
			if err != nil {
				t.Error(err)
			}
			links[i] = link
		})
	}
	wg.Wait()

	open := slices.DeleteFunc(slices.Clone(remote.sessions), func(s StripeCheckoutSessionResponse) bool { return remote.closed[s.ID] })
	if len(open) != 1 || !slices.Contains(links, open[0].URL) {
		t.Errorf("open pages %+v, links %v", open, links)
	}
	if len(remote.customers) != 1 || remote.conflicts == 0 {
		t.Errorf("%d customers after %d conflicts", len(remote.customers), remote.conflicts)
	}
}

func TestSecondSubscriptionKeepsTheStoredOne(t *testing.T) {
	ctx := context.Background()
	stripe := &fakeStripeClient{}
	s, repo := seatBilling(t, stripe)
	s.cfg.Billing.StripeWebhookSecret = "whsec_test"
	events := 0
	send := func(kind, object string) {
		t.Helper()
		events++
		payload := fmt.Appendf(nil, `{"id":"evt_%d","type":%q,"data":{"object":%s}}`, events, kind, object)
		if err := s.HandleStripeWebhook(ctx, payload, signStripePayloadForTest(payload, "whsec_test", time.Now().Unix())); err != nil {
			t.Fatal(err)
		}
	}
	stored := func(id, plan, status string) {
		t.Helper()
		if sub := repo.subsByTenant[7]; sub.StripeSubscriptionID != id || sub.PlanCode != plan || sub.Status != status {
			t.Fatalf("stored %s %s %s, want %s %s %s", sub.StripeSubscriptionID, sub.PlanCode, sub.Status, id, plan, status)
		}
	}
	first := customerSubscription("sub_first", "active", "price_business", 10)
	second := customerSubscription("sub_second", "active", "price_pro", 20)
	object := func(id string) string {
		return fmt.Sprintf(`{"id":%q,"customer":"cus_7","status":"active","metadata":{"tenant_id":"7"}}`, id)
	}

	stripe.subs, stripe.remoteSub = []StripeSubscriptionObject{first}, &first
	send("customer.subscription.created", object("sub_first"))
	stored("sub_first", PlanCodeBusiness, "active")

	stripe.subs, stripe.remoteSub = []StripeSubscriptionObject{second, first}, &second
	send("customer.subscription.created", object("sub_second"))
	send("checkout.session.completed", `{"customer":"cus_7","subscription":"sub_second","metadata":{"tenant_id":"7","plan_code":"pro"}}`)
	send("invoice.payment_failed", `{"customer":"cus_7","subscription":"sub_second"}`)
	send("invoice.payment_failed", `{"customer":"cus_7","parent":{"subscription_details":{"subscription":"sub_second"}}}`)
	stored("sub_first", PlanCodeBusiness, "active")

	// Someone ends one of the two in Stripe. The workspace keeps the plan of the other one.
	ended := second
	ended.Status = "canceled"
	stripe.subs, stripe.remoteSub = []StripeSubscriptionObject{first}, &ended
	send("customer.subscription.deleted", object("sub_second"))
	stored("sub_first", PlanCodeBusiness, "active")

	ended = first
	ended.Status = "canceled"
	stripe.subs, stripe.remoteSub = []StripeSubscriptionObject{second}, &ended
	send("customer.subscription.deleted", object("sub_first"))
	stored("sub_second", PlanCodePro, "active")

	ended = second
	ended.Status = "canceled"
	stripe.subs, stripe.remoteSub = nil, &ended
	send("customer.subscription.deleted", object("sub_second"))
	stored("sub_second", PlanCodePro, "canceled")
}

func TestExistingSubscriptionPrefersTheStoredOne(t *testing.T) {
	first := customerSubscription("sub_first", "active", "price_pro", 1)
	second := customerSubscription("sub_second", "active", "price_pro", 2)
	stored := customerSubscription("sub_stored", "past_due", "price_pro", 3)
	for _, test := range []struct {
		subs []StripeSubscriptionObject
		want string
	}{
		{[]StripeSubscriptionObject{second, first, stored}, "sub_stored"},
		{[]StripeSubscriptionObject{stored, second, first}, "sub_stored"},
		{[]StripeSubscriptionObject{second, first}, "sub_first"},
		{[]StripeSubscriptionObject{first, second}, "sub_first"},
	} {
		s, _ := seatBilling(t, &fakeStripeClient{subs: test.subs})
		if got, err := s.existingSubscription(context.Background(), "cus_7", "sub_stored"); err != nil || got.ID != test.want {
			t.Errorf("got %+v, %v, want %s", got, err, test.want)
		}
	}
}

// Request 1 has chosen its page as the newest when request 2 creates a newer one.
func TestCheckoutKeepsAPageNewerThanItsOwn(t *testing.T) {
	ctx := context.Background()
	stripe := &fakeStripeClient{checkoutURL: checkoutPage}
	s, _ := seatBilling(t, stripe)
	newer := StripeCheckoutSessionResponse{ID: "cs_newer", URL: checkoutPage + "/newer", Created: 101}
	lists := 0
	stripe.onList = func() {
		if lists++; lists == 2 {
			stripe.open = append(stripe.open, newer)
		}
	}
	if _, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business"}); err != nil || len(stripe.expired) != 0 {
		t.Fatalf("request 1 closed %v, %v", stripe.expired, err)
	}
	kept, err := s.keepNewestCheckout(ctx, "cus_7", &newer)
	if err != nil || kept.ID != newer.ID || len(stripe.open) != 1 || stripe.open[0].ID != newer.ID {
		t.Fatalf("request 2 kept %+v, open %+v, %v", kept, stripe.open, err)
	}
}

// A declined card can leave a subscription that was never paid. It neither blocks the next
// checkout nor replaces the trial.
func TestDeclinedFirstPayment(t *testing.T) {
	ctx := context.Background()
	for _, status := range []string{"incomplete", "incomplete_expired"} {
		remote := customerSubscription("sub_declined", status, "price_business", 10)
		stripe := &fakeStripeClient{checkoutURL: checkoutPage, remoteSub: &remote}
		s, repo := seatBilling(t, stripe)
		s.cfg.Billing.StripeWebhookSecret = "whsec_test"
		ends := time.Now().Add(72 * time.Hour)
		repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodePro, Status: "trialing", StripeCustomerID: "cus_7", TrialEndsAt: &ends}
		for kind, object := range map[string]string{
			"customer.subscription.created": `{"id":"sub_declined","customer":"cus_7","metadata":{"tenant_id":"7"}}`,
			"customer.subscription.updated": `{"id":"sub_declined","customer":"cus_7","metadata":{"tenant_id":"7"}}`,
			"checkout.session.completed":    `{"customer":"cus_7","subscription":"sub_declined","metadata":{"tenant_id":"7","plan_code":"business"}}`,
			"invoice.payment_failed":        `{"customer":"cus_7","subscription":"sub_declined"}`,
		} {
			payload := fmt.Appendf(nil, `{"id":"evt_%s","type":%q,"data":{"object":%s}}`, kind, kind, object)
			if err := s.HandleStripeWebhook(ctx, payload, signStripePayloadForTest(payload, "whsec_test", time.Now().Unix())); err != nil {
				t.Fatal(err)
			}
			if sub := repo.subsByTenant[7]; sub.PlanCode != PlanCodePro || sub.Status != "trialing" || sub.StripeSubscriptionID != "" {
				t.Fatalf("%s %s changed the trial: %+v", status, kind, sub)
			}
		}
		if link, err := s.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "business"}); err != nil || link != checkoutPage {
			t.Fatalf("%s: %q %v", status, link, err)
		}
	}
}

// While a first payment is being processed, a second checkout could charge the customer twice.
func TestFirstPaymentRunning(t *testing.T) {
	ctx := context.Background()
	running := customerSubscription("sub_first", "incomplete", "price_business", 10)
	running.LatestInvoice = &StripeInvoice{Status: "open", PaymentIntent: StripePaymentIntent{Status: "processing"}}
	order := CheckoutSessionRequest{PlanCode: "business"}

	stripe := &fakeStripeClient{checkoutURL: checkoutPage, subs: []StripeSubscriptionObject{running}}
	s, _ := seatBilling(t, stripe)
	if link, err := s.CreateCheckoutSession(ctx, 7, order); link != "" || !errors.Is(err, ErrPaymentDue) || len(stripe.open) != 0 {
		t.Errorf("before: %q %v, open %+v", link, err, stripe.open)
	}

	// The customer pays on the earlier page while the new one is made.
	stripe = &fakeStripeClient{checkoutURL: checkoutPage}
	stripe.onList = func() { stripe.subs = []StripeSubscriptionObject{running} }
	s, _ = seatBilling(t, stripe)
	if link, err := s.CreateCheckoutSession(ctx, 7, order); link != "" || !errors.Is(err, ErrPaymentDue) || len(stripe.open) != 0 {
		t.Errorf("meanwhile: %q %v, open %+v", link, err, stripe.open)
	}

	// It hides neither a running subscription nor the end of the stored one.
	active := customerSubscription("sub_active", "active", "price_pro", 20)
	stripe.onList, stripe.subs = nil, []StripeSubscriptionObject{running, active}
	if found, err := s.existingSubscription(ctx, "cus_7", ""); err != nil || found == nil || found.ID != "sub_active" {
		t.Errorf("found %+v, %v", found, err)
	}
	ended := customerSubscription("sub_old", "canceled", "price_pro", 5)
	stripe = &fakeStripeClient{remoteSub: &ended, subs: []StripeSubscriptionObject{running}}
	s, repo := seatBilling(t, stripe)
	s.cfg.Billing.StripeWebhookSecret = "whsec_test"
	repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodePro, Status: "active", StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_old"}
	payload := []byte(`{"id":"evt_1","type":"customer.subscription.deleted","data":{"object":{"id":"sub_old","customer":"cus_7"}}}`)
	if err := s.HandleStripeWebhook(ctx, payload, signStripePayloadForTest(payload, "whsec_test", time.Now().Unix())); err != nil || repo.subsByTenant[7].Status != "canceled" {
		t.Errorf("ended: %+v, %v", repo.subsByTenant[7], err)
	}
}

// An earlier invoice that is paid starts a subscription, so an open checkout page must not start another.
func TestNewSubscriptionClosesCheckouts(t *testing.T) {
	ctx := context.Background()
	paid := customerSubscription("sub_first", "active", "price_business", 10)
	page := StripeCheckoutSessionResponse{ID: "cs_open", Created: 20}
	for _, test := range []struct {
		stored, status string
		closed         int
		fails          bool
	}{
		{"", "active", 1, false},
		{"sub_first", "active", 0, false},
		{"", "incomplete", 0, false},
		{"", "active", 0, true},
	} {
		paid.Status = test.status
		stripe := &fakeStripeClient{open: []StripeCheckoutSessionResponse{page}}
		if test.fails {
			stripe.onExpire = func(string) error { return errors.New("not now") }
		}
		s, repo := seatBilling(t, stripe)
		repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodePro, Status: "trialing", StripeCustomerID: "cus_7", StripeSubscriptionID: test.stored}
		if err := s.applyStripeSubscriptionObject(ctx, 7, &paid, false); err != nil || len(stripe.expired) != test.closed {
			t.Errorf("%+v: closed %v, %v", test, stripe.expired, err)
		}
		if test.status == "active" && repo.subsByTenant[7].StripeSubscriptionID != "sub_first" {
			t.Errorf("%+v: stored %+v", test, repo.subsByTenant[7])
		}
	}
}

// Stripe sends an event again only until it is recorded, so a slow or broken connection must not
// cost the customer the paid plan.
func TestPaidPlanIsStoredBeforeClosingCheckouts(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	paid := customerSubscription("sub_first", "active", "price_business", 10)
	stripe := &fakeStripeClient{remoteSub: &paid, open: []StripeCheckoutSessionResponse{{ID: "cs_open", Created: 20}}, onList: cancel}
	s, repo := seatBilling(t, stripe)
	s.cfg.Billing.StripeWebhookSecret = "whsec_test"
	repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodePro, Status: "trialing", StripeCustomerID: "cus_7"}
	payload := []byte(`{"id":"evt_1","type":"invoice.paid","data":{"object":{"id":"in_7","customer":"cus_7","subscription":"sub_first"}}}`)
	if err := s.HandleStripeWebhook(ctx, payload, signStripePayloadForTest(payload, "whsec_test", time.Now().Unix())); err != nil {
		t.Fatal(err)
	}
	if got := repo.subsByTenant[7]; got.PlanCode != PlanCodeBusiness || got.StripeSubscriptionID != "sub_first" {
		t.Errorf("stored %+v", got)
	}
	if ctx.Err() == nil || !slices.Equal(stripe.expired, []string{"cs_open"}) {
		t.Errorf("closed %v, %v", stripe.expired, ctx.Err())
	}
}

func TestStripeRequestsOfACheckout(t *testing.T) {
	keys := []string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/customers":
			key := r.Header.Get("Idempotency-Key")
			keys = append(keys, key)
			if key == keys[0] {
				w.WriteHeader(http.StatusInternalServerError)
				fmt.Fprint(w, `{"error":{"message":"server error"}}`)
				return
			}
			fmt.Fprint(w, `{"id":"cus_7"}`)
		case "/v1/checkout/sessions":
			if got := r.Header.Get("Stripe-Version"); got != stripeCheckoutAPIVersion {
				t.Errorf("checkout with version %q", got)
			}
			fmt.Fprint(w, `{"id":"cs_7"}`)
		case "/v1/subscriptions":
			if r.Header.Get("Stripe-Version") != stripeAPIVersion || r.URL.Query().Get("customer") != "cus_7" || r.URL.Query().Get("expand[]") != "data.latest_invoice.payment_intent" {
				t.Errorf("list with %q %q", r.Header.Get("Stripe-Version"), r.URL.RawQuery)
			}
			fmt.Fprint(w, `{"data":[{"id":"sub_1","status":"incomplete"},{"id":"sub_2","status":"past_due"},{"id":"sub_3","status":"incomplete_expired"},{"id":"sub_4","status":"canceled"},
				{"id":"sub_5","status":"incomplete","latest_invoice":{"status":"open","payment_intent":{"status":"processing"}}},
				{"id":"sub_6","status":"incomplete","latest_invoice":{"status":"open","payment_intent":{"status":"requires_payment_method"}}},
				{"id":"sub_7","status":"incomplete","latest_invoice":{"status":"open","payment_intent":{"status":"requires_action"}}},
				{"id":"sub_8","status":"active","latest_invoice":{"status":"paid","payment_intent":null}}]}`)
		}
	}))
	defer server.Close()
	client := NewHTTPStripeClient("sk_test_local", server.URL)
	ctx := context.Background()
	// The second call meets the stored server error again and uses the same next key.
	for range 2 {
		if id, err := client.CreateCustomer(ctx, "owner@example.test", "Acme", 7); err != nil || id != "cus_7" {
			t.Fatalf("%q %v", id, err)
		}
	}
	if len(keys) != 4 || keys[1] == keys[0] || keys[2] != keys[0] || keys[3] != keys[1] {
		t.Errorf("keys %v", keys)
	}
	if _, err := client.CreateCheckoutSession(ctx, StripeCheckoutSessionRequest{CustomerID: "cus_7"}); err != nil {
		t.Fatal(err)
	}
	if subs, err := client.ListSubscriptions(ctx, "cus_7"); err != nil || len(subs) != 3 || subs[0].ID != "sub_2" || subs[1].ID != "sub_5" || subs[2].ID != "sub_8" {
		t.Errorf("subscriptions %+v, %v", subs, err)
	}
}
