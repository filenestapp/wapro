package services

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

const endedAt = 1_800_000_000

// endedBilling is a workspace whose subscription sub_7 has ended with the unpaid invoice in_old.
func endedBilling(t *testing.T) (stripe *fakeStripeClient, repo *fakeBillingRepo, send func(id, kind, object string) error) {
	t.Helper()
	stripe, repo, sendWith := endedBillingContext(t)
	return stripe, repo, func(id, kind, object string) error {
		return sendWith(context.Background(), id, kind, object)
	}
}

func endedBillingContext(t *testing.T) (stripe *fakeStripeClient, repo *fakeBillingRepo, send func(ctx context.Context, id, kind, object string) error) {
	t.Helper()
	ended := customerSubscription("sub_7", "canceled", "price_business", 1)
	ended.EndedAt = endedAt
	stripe = &fakeStripeClient{
		remote: map[string]*StripeSubscriptionObject{"sub_7": &ended},
		unpaid: map[string][]StripeInvoice{"sub_7": {{ID: "in_old", Status: "open"}}},
	}
	s, repo := seatBilling(t, stripe)
	s.cfg.Billing.StripeWebhookSecret = "whsec_test"
	repo.subsByTenant[7] = &models.Subscription{TenantID: 7, PlanCode: PlanCodeBusiness, Status: "past_due", StripeCustomerID: "cus_7", StripeSubscriptionID: "sub_7", HasOpenInvoice: true}
	return stripe, repo, func(ctx context.Context, id, kind, object string) error {
		payload := fmt.Appendf(nil, `{"id":%q,"type":%q,"data":{"object":%s}}`, id, kind, object)
		return s.HandleStripeWebhook(ctx, payload, signStripePayloadForTest(payload, "whsec_test", time.Now().Unix()))
	}
}

func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var out bytes.Buffer
	previous := log.Writer()
	log.SetOutput(io.MultiWriter(&out, previous))
	t.Cleanup(func() { log.SetOutput(previous) })
	return &out
}

const (
	deletedEvent  = "customer.subscription.deleted"
	deletedObject = `{"id":"sub_7","customer":"cus_7","status":"canceled","metadata":{"tenant_id":"7"}}`
	oldInvoice    = `{"id":"in_old","customer":"cus_7","subscription":"sub_7","amount_paid":4900,"status_transitions":{"paid_at":%d}}`
)

func TestEndedSubscriptionVoidsItsUnpaidInvoices(t *testing.T) {
	stripe, repo, send := endedBilling(t)
	stripe.unpaid["sub_7"] = append(stripe.unpaid["sub_7"], StripeInvoice{ID: "in_older", Status: "uncollectible"})
	// The same event can come twice, also under another ID.
	for _, id := range []string{"evt_1", "evt_1", "evt_2"} {
		if err := send(id, deletedEvent, deletedObject); err != nil {
			t.Fatal(err)
		}
	}
	if want := []string{"in_old", "in_older"}; !slices.Equal(stripe.voided, want) {
		t.Errorf("voided %v, want %v", stripe.voided, want)
	}
	if stored := repo.subsByTenant[7]; stored.Status != "canceled" || stored.HasOpenInvoice {
		t.Errorf("stored %+v", stored)
	}
}

func TestEndedSubscriptionLeavesTheNewOneAlone(t *testing.T) {
	stripe, repo, send := endedBilling(t)
	running := customerSubscription("sub_new", "active", "price_business", 2)
	running.LatestInvoice = &StripeInvoice{ID: "in_new", Status: "paid"}
	stripe.subs = []StripeSubscriptionObject{running}
	stripe.unpaid["sub_new"] = []StripeInvoice{{ID: "in_new_seats", Status: "open"}}
	repo.subsByTenant[7].StripeSubscriptionID = "sub_new"
	repo.subsByTenant[7].Status = "active"
	if err := send("evt_1", deletedEvent, deletedObject); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(stripe.voided, []string{"in_old"}) {
		t.Errorf("voided %v", stripe.voided)
	}
	if stored := repo.subsByTenant[7]; stored.Status != "active" || stored.StripeSubscriptionID != "sub_new" {
		t.Errorf("stored %+v", stored)
	}
	// The old invoice was paid before the server could void it.
	logged := captureLog(t)
	if err := send("evt_2", "invoice.paid", fmt.Sprintf(oldInvoice, endedAt+5)); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(logged.String(), "ERROR billing: stripe customer cus_7 paid invoice in_old after subscription sub_7 ended") {
		t.Errorf("log %q", logged)
	}
	if stored := repo.subsByTenant[7]; stored.Status != "active" || stored.StripeSubscriptionID != "sub_new" {
		t.Errorf("stored after the payment %+v", stored)
	}
}

func TestInvoicesOfARunningSubscriptionStay(t *testing.T) {
	for _, status := range []string{"active", "past_due", "unpaid"} {
		for _, kind := range []string{"invoice.payment_failed", "invoice.paid", "customer.subscription.updated", "customer.subscription.pending_update_expired"} {
			t.Run(status+"/"+kind, func(t *testing.T) {
				stripe, _, send := endedBilling(t)
				running := customerSubscription("sub_7", status, "price_business", 1)
				running.LatestInvoice = &StripeInvoice{ID: "in_old", Status: "open"}
				stripe.remote["sub_7"], stripe.subs = &running, []StripeSubscriptionObject{running}
				object := fmt.Sprintf(oldInvoice, endedAt)
				if strings.HasPrefix(kind, "customer.subscription.") {
					object = fmt.Sprintf(`{"id":"sub_7","customer":"cus_7","status":%q}`, status)
				}
				logged := captureLog(t)
				if err := send("evt_1", kind, object); err != nil {
					t.Fatal(err)
				}
				if len(stripe.voided) != 0 || strings.Contains(logged.String(), "ERROR") {
					t.Errorf("voided %v, log %q", stripe.voided, logged)
				}
			})
		}
	}
}

func TestFailedVoidIsTriedAgain(t *testing.T) {
	stripe, repo, send := endedBilling(t)
	stripe.unpaid["sub_7"] = append(stripe.unpaid["sub_7"], StripeInvoice{ID: "in_older", Status: "open"})
	down := errors.New("stripe is down")
	stripe.onVoid = func(id string) error {
		if id == "in_old" {
			return down
		}
		return nil
	}
	logged := captureLog(t)
	if err := send("evt_1", deletedEvent, deletedObject); !errors.Is(err, down) {
		t.Fatalf("answer %v", err)
	}
	if got := logged.String(); strings.Count(got, "ERROR billing: stripe subscription sub_7 ended") != 1 || !strings.Contains(got, "stripe is down") {
		t.Errorf("log %q", got)
	}
	// The other invoice is voided and the subscription has ended all the same.
	if stored := repo.subsByTenant[7]; stored.Status != "canceled" || !slices.Equal(stripe.voided, []string{"in_older"}) {
		t.Errorf("stored %+v, voided %v", stored, stripe.voided)
	}
	stripe.onVoid = nil
	if err := send("evt_1", deletedEvent, deletedObject); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(stripe.voided, []string{"in_older", "in_old"}) {
		t.Errorf("voided %v", stripe.voided)
	}
}

func TestConnectionCutWhileVoiding(t *testing.T) {
	for kind, object := range map[string]string{deletedEvent: deletedObject, "invoice.payment_failed": fmt.Sprintf(oldInvoice, 0)} {
		t.Run(kind, func(t *testing.T) {
			stripe, repo, send := endedBillingContext(t)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			stripe.onVoid = func(string) error { cancel(); return nil }
			if err := send(ctx, "evt_1", kind, object); !errors.Is(err, context.Canceled) {
				t.Fatalf("answer %v", err)
			}
			if stored := repo.subsByTenant[7]; stored.Status != "canceled" || len(stripe.voided) != 0 {
				t.Errorf("stored %+v, voided %v", stored, stripe.voided)
			}
			stripe.onVoid = nil
			if err := send(context.Background(), "evt_1", kind, object); err != nil || !slices.Equal(stripe.voided, []string{"in_old"}) {
				t.Errorf("sent again: voided %v, %v", stripe.voided, err)
			}
		})
	}
}

func TestSeatChangeWhileVoidingStays(t *testing.T) {
	for kind, object := range map[string]string{deletedEvent: deletedObject, "invoice.payment_failed": fmt.Sprintf(oldInvoice, 0)} {
		t.Run(kind, func(t *testing.T) {
			stripe, repo, send := endedBilling(t)
			running := func(seats int) []StripeSubscriptionObject {
				sub := customerSubscription("sub_new", "active", "price_business", 2)
				sub.Items.Data[0].Quantity = seats
				sub.LatestInvoice = &StripeInvoice{Status: "paid"}
				return []StripeSubscriptionObject{sub}
			}
			stripe.subs = running(4)
			stripe.onVoid = func(string) error {
				stripe.subs = running(9)
				return send("evt_seats", "customer.subscription.updated", `{"id":"sub_new","customer":"cus_7","status":"active"}`)
			}
			if err := send("evt_1", kind, object); err != nil {
				t.Fatal(err)
			}
			if stored := repo.subsByTenant[7]; stored.SeatLimit != 9 || stored.StripeSubscriptionID != "sub_new" || !slices.Equal(stripe.voided, []string{"in_old"}) {
				t.Errorf("stored %+v, voided %v", stored, stripe.voided)
			}
		})
	}
}

func TestInvoicePaidWhileItIsVoided(t *testing.T) {
	stripe, _, send := endedBilling(t)
	stripe.onVoid = func(id string) error {
		stripe.settle(id)
		return &StripeError{Status: 400, Message: "This invoice is already paid"}
	}
	if err := send("evt_1", deletedEvent, deletedObject); err != nil {
		t.Fatal(err)
	}
}

func TestPaymentRunningWhenTheSubscriptionEnds(t *testing.T) {
	stripe, _, send := endedBilling(t)
	stripe.unpaid["sub_7"][0].PaymentIntent.Status = "processing"
	if err := send("evt_1", deletedEvent, deletedObject); err != nil || len(stripe.voided) != 0 {
		t.Fatalf("voided %v, %v", stripe.voided, err)
	}
	stripe.unpaid["sub_7"][0].PaymentIntent.Status = "requires_payment_method"
	if err := send("evt_2", "invoice.payment_failed", fmt.Sprintf(oldInvoice, 0)); err != nil || !slices.Equal(stripe.voided, []string{"in_old"}) {
		t.Fatalf("after the failed payment: voided %v, %v", stripe.voided, err)
	}
}

func TestPaymentAfterTheEndIsLogged(t *testing.T) {
	for name, test := range map[string]struct {
		object string
		logged int
	}{
		"after the end":       {fmt.Sprintf(oldInvoice, endedAt+1), 1},
		"newer API version":   {fmt.Sprintf(`{"id":"in_old","customer":"cus_7","parent":{"subscription_details":{"subscription":"sub_7"}},"amount_paid":4900,"status_transitions":{"paid_at":%d}}`, endedAt+1), 1},
		"late event":          {fmt.Sprintf(oldInvoice, endedAt-1), 0},
		"nothing to pay back": {fmt.Sprintf(`{"id":"in_old","customer":"cus_7","subscription":"sub_7","amount_paid":0,"status_transitions":{"paid_at":%d}}`, endedAt+1), 0},
	} {
		t.Run(name, func(t *testing.T) {
			stripe, repo, send := endedBilling(t)
			repo.subsByTenant[7].Status = "canceled"
			logged := captureLog(t)
			for range 2 {
				if err := send("evt_1", "invoice.paid", test.object); err != nil {
					t.Fatal(err)
				}
			}
			if got := strings.Count(logged.String(), "ERROR billing"); got != test.logged || len(stripe.voided) != 0 {
				t.Errorf("%d errors, want %d; voided %v", got, test.logged, stripe.voided)
			}
			if repo.subsByTenant[7].Status != "canceled" {
				t.Errorf("stored %+v", repo.subsByTenant[7])
			}
		})
	}
}

func TestInvoicesOfACustomerWithoutAWorkspaceStay(t *testing.T) {
	stripe, _, send := endedBilling(t)
	stripe.unpaid["sub_other"] = []StripeInvoice{{ID: "in_other", Status: "open"}}
	other := customerSubscription("sub_other", "canceled", "price_other", 1)
	other.Customer, other.Metadata = "cus_other", nil
	stripe.remote["sub_other"] = &other
	if err := send("evt_1", deletedEvent, `{"id":"sub_other","customer":"cus_other","status":"canceled"}`); err != nil || len(stripe.voided) != 0 {
		t.Errorf("voided %v, %v", stripe.voided, err)
	}
}

func TestStripeRequestsForUnpaidInvoices(t *testing.T) {
	var requests []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			requests = append(requests, r.Method+" "+r.URL.Path)
			fmt.Fprint(w, `{"id":"in_1","status":"void"}`)
			return
		}
		query := r.URL.Query()
		requests = append(requests, fmt.Sprintf("%s %s %s %s %s", r.Method, r.URL.Path, query.Get("subscription"), query.Get("status"), query.Get("expand[]")))
		fmt.Fprintf(w, `{"data":[{"id":"in_%s","status":%q,"payment_intent":{"status":"processing"}}]}`, query.Get("status"), query.Get("status"))
	}))
	defer server.Close()
	client := NewHTTPStripeClient("sk_test_local", server.URL)
	ctx := context.Background()
	unpaid, err := client.ListUnpaidInvoices(ctx, "sub_7")
	if err != nil || len(unpaid) != 2 || unpaid[0].ID != "in_open" || unpaid[1].ID != "in_uncollectible" || unpaid[0].PaymentIntent.Status != "processing" {
		t.Errorf("unpaid %+v, %v", unpaid, err)
	}
	if err := client.VoidInvoice(ctx, "in_1"); err != nil {
		t.Error(err)
	}
	if _, err := client.ListUnpaidInvoices(ctx, ""); err == nil {
		t.Error("listed invoices without a subscription")
	}
	want := []string{"GET /v1/invoices sub_7 open data.payment_intent", "GET /v1/invoices sub_7 uncollectible data.payment_intent", "POST /v1/invoices/in_1/void"}
	if !slices.Equal(requests, want) {
		t.Errorf("requests %q, want %q", requests, want)
	}
}
