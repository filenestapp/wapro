package services

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

const stripeAPIVersion = "2024-06-20"

// Since this version a declined payment on a checkout page leaves no incomplete subscription:
// https://docs.stripe.com/changelog/basil/2025-03-31/checkout-legacy-subscription-upgrade
const stripeCheckoutAPIVersion = "2025-03-31.basil"

// StripeClient abstracts Stripe HTTP Billing operations for testability.
type StripeClient interface {
	IsConfigured() bool
	CreateCustomer(ctx context.Context, email, name string, tenantID uint) (string, error)
	CreateCheckoutSession(ctx context.Context, req StripeCheckoutSessionRequest) (*StripeCheckoutSessionResponse, error)
	// CreateBillingPortalSession uses the default portal settings of the account without a configuration.
	CreateBillingPortalSession(ctx context.Context, customerID, returnURL, configuration string) (*StripePortalSessionResponse, error)
	// CreateSubscriptionUpdateSession opens the Stripe page where the customer confirms a new
	// price or quantity.
	CreateSubscriptionUpdateSession(ctx context.Context, req StripeSubscriptionUpdateRequest) (*StripePortalSessionResponse, error)
	GetSubscription(ctx context.Context, subscriptionID string) (*StripeSubscriptionObject, error)
	// ListSubscriptions returns the subscriptions of a customer that started and have not ended.
	ListSubscriptions(ctx context.Context, customerID string) ([]StripeSubscriptionObject, error)
	// ListOpenCheckoutSessions returns the subscription checkouts that the customer can still pay.
	ListOpenCheckoutSessions(ctx context.Context, customerID string) ([]StripeCheckoutSessionResponse, error)
	// ExpireCheckoutSession fails when the checkout is not open any more.
	ExpireCheckoutSession(ctx context.Context, sessionID string) error
	// ListUnpaidInvoices returns the invoices of a subscription that can still be paid.
	ListUnpaidInvoices(ctx context.Context, subscriptionID string) ([]StripeInvoice, error)
	// VoidInvoice fails when the invoice was paid or voided meanwhile.
	VoidInvoice(ctx context.Context, invoiceID string) error
}

type StripeSubscriptionUpdateRequest struct {
	CustomerID     string
	SubscriptionID string
	ItemID         string
	// PriceID is empty when only the quantity changes.
	PriceID   string
	Quantity  int
	ReturnURL string
	// CompletedURL opens after the confirmation. Without it Stripe shows its own page.
	CompletedURL string
	// Configuration names the portal settings, which must offer the new price. Empty: the default ones.
	Configuration string
}

type StripeCheckoutSessionRequest struct {
	CustomerID        string
	ClientReferenceID string
	PriceID           string
	Quantity          int
	SuccessURL        string
	CancelURL         string
	TrialPeriodDays   int
	Metadata          map[string]string
}

type StripeCheckoutSessionResponse struct {
	ID      string `json:"id"`
	URL     string `json:"url"`
	Mode    string `json:"mode"`
	Created int64  `json:"created"`
}

type StripePortalSessionResponse struct {
	ID  string `json:"id"`
	URL string `json:"url"`
}

type StripeSubscriptionObject struct {
	ID                 string            `json:"id"`
	Customer           string            `json:"customer"`
	Status             string            `json:"status"`
	CurrentPeriodStart int64             `json:"current_period_start"`
	CurrentPeriodEnd   int64             `json:"current_period_end"`
	TrialEnd           *int64            `json:"trial_end"`
	CancelAtPeriodEnd  bool              `json:"cancel_at_period_end"`
	CancelAt           int64             `json:"cancel_at"`
	Created            int64             `json:"created"`
	EndedAt            int64             `json:"ended_at"`
	Metadata           map[string]string `json:"metadata"`
	// Schedule is the ID of the schedule that holds a change for the end of the billing period.
	Schedule string `json:"schedule"`
	// LatestInvoice is nil for a subscription that was never charged.
	LatestInvoice *StripeInvoice `json:"latest_invoice"`
	Items         struct {
		Data []StripeSubscriptionItem `json:"data"`
	} `json:"items"`
}

// StripeInvoice has no status when Stripe sent only the ID of the invoice, as events do.
type StripeInvoice struct {
	ID            string              `json:"id"`
	Status        string              `json:"status"`
	PaymentIntent StripePaymentIntent `json:"payment_intent"`
}

// StripePaymentIntent has no status unless the request expands it.
type StripePaymentIntent struct {
	Status string `json:"status"`
}

func (p *StripePaymentIntent) UnmarshalJSON(data []byte) error {
	if len(data) > 0 && data[0] == '"' {
		*p = StripePaymentIntent{}
		return nil
	}
	type plain StripePaymentIntent
	return json.Unmarshal(data, (*plain)(p))
}

func (i *StripeInvoice) UnmarshalJSON(data []byte) error {
	if len(data) > 0 && data[0] == '"' {
		*i = StripeInvoice{}
		return nil
	}
	type plain StripeInvoice
	return json.Unmarshal(data, (*plain)(i))
}

// paid tells that the customer has paid for the items and the period of the subscription. Stripe
// changes both before the payment, and keeps the change when the payment fails:
// https://docs.stripe.com/billing/subscriptions/pending-updates
func (s *StripeSubscriptionObject) paid() bool {
	return (s.Status == "active" || s.Status == "trialing") &&
		(s.LatestInvoice == nil || s.LatestInvoice.Status == "paid")
}

// neverPaid tells that the first payment of the subscription did not succeed.
func (s *StripeSubscriptionObject) neverPaid() bool {
	return s.Status == "incomplete" || s.Status == "incomplete_expired"
}

// givenUp tells that the latest invoice will not be collected. Stripe then calls the subscription
// active again, although nobody paid.
func (s *StripeSubscriptionObject) givenUp() bool {
	return s.Status == "active" && s.LatestInvoice != nil && s.LatestInvoice.Status == "uncollectible"
}

// firstPaymentRunning tells that the first payment of the subscription can still succeed without the
// customer. After a declined card it is not running, so the customer can start again.
func (s *StripeSubscriptionObject) firstPaymentRunning() bool {
	return s.Status == "incomplete" && s.LatestInvoice != nil && s.LatestInvoice.Status == "open" &&
		s.LatestInvoice.PaymentIntent.Status == "processing"
}

// setToEnd tells that the subscription ends at some time unless the customer resumes it. Stripe can
// set only the date, without CancelAtPeriodEnd and also in a later period.
func (s *StripeSubscriptionObject) setToEnd() bool {
	return s.CancelAtPeriodEnd || s.CancelAt > 0
}

// endsWithPeriod tells that the subscription does not renew after the current period. With a later end
// it still renews before that.
func (s *StripeSubscriptionObject) endsWithPeriod() bool {
	_, end := s.period()
	return s.CancelAtPeriodEnd || s.CancelAt > 0 && s.CancelAt <= end
}

// period returns the start and the end of the current billing period, or 0.
func (s *StripeSubscriptionObject) period() (start, end int64) {
	start, end = s.CurrentPeriodStart, s.CurrentPeriodEnd
	if len(s.Items.Data) > 0 {
		if start == 0 {
			start = s.Items.Data[0].CurrentPeriodStart
		}
		if end == 0 {
			end = s.Items.Data[0].CurrentPeriodEnd
		}
	}
	return start, end
}

// renewing tells that Stripe has started a new period and not charged it yet. The invoice stays a
// draft for about an hour.
func (s *StripeSubscriptionObject) renewing() bool {
	return s.LatestInvoice != nil && s.LatestInvoice.Status == "draft"
}

// paymentDue tells that the customer has to pay an invoice before the subscription can change.
func (s *StripeSubscriptionObject) paymentDue() bool {
	return s.Status != "active" && s.Status != "trialing" || s.givenUp() || s.LatestInvoice != nil && s.LatestInvoice.Status == "open"
}

type StripeSubscriptionItem struct {
	ID       string `json:"id"`
	Quantity int    `json:"quantity"`
	// Webhook events in newer Stripe API versions hold the billing period here only.
	CurrentPeriodStart int64 `json:"current_period_start"`
	CurrentPeriodEnd   int64 `json:"current_period_end"`
	Price              struct {
		ID        string `json:"id"`
		Recurring struct {
			Interval string `json:"interval"`
		} `json:"recurring"`
	} `json:"price"`
}

// StripeError is an error that Stripe answered.
type StripeError struct {
	Status        int
	Code, Message string
}

func (e *StripeError) Error() string {
	return fmt.Sprintf("stripe error (%d): %s", e.Status, e.Message)
}

type HTTPStripeClient struct {
	secretKey  string
	baseURL    string
	httpClient *http.Client
}

func NewHTTPStripeClient(secretKey, baseURL string) *HTTPStripeClient {
	trimmedBase := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if trimmedBase == "" {
		trimmedBase = "https://api.stripe.com"
	}
	return &HTTPStripeClient{
		secretKey: strings.TrimSpace(secretKey),
		baseURL:   trimmedBase,
		httpClient: &http.Client{
			Timeout: 15 * time.Second,
		},
	}
}

func (c *HTTPStripeClient) IsConfigured() bool {
	return c != nil && c.secretKey != ""
}

func (c *HTTPStripeClient) CreateCustomer(ctx context.Context, email, name string, tenantID uint) (string, error) {
	if !c.IsConfigured() {
		return "", ErrStripeNotConfigured
	}
	form := url.Values{}
	if strings.TrimSpace(email) != "" {
		form.Set("email", strings.TrimSpace(email))
	}
	if strings.TrimSpace(name) != "" {
		form.Set("name", strings.TrimSpace(name))
	}
	form.Set("metadata[tenant_id]", strconv.FormatUint(uint64(tenantID), 10))

	var resp struct {
		ID string `json:"id"`
	}
	// Two first checkouts at the same time must get the same customer, so both use the same keys.
	sum := sha256.Sum256([]byte(form.Encode()))
	key := "customer-" + hex.EncodeToString(sum[:])
	for attempt, failures := 0, 0; ; attempt++ {
		err := c.do(ctx, http.MethodPost, "/v1/customers", form, map[string]string{"Idempotency-Key": fmt.Sprintf("%s-%d", key, failures)}, &resp)
		if err == nil {
			break
		}
		var stripeErr *StripeError
		if attempt == 5 || !errors.As(err, &stripeErr) {
			return "", err
		}
		switch {
		case stripeErr.Status >= 500:
			// Stripe repeats a stored server error for this key.
			failures++
		case stripeErr.Code == "idempotency_key_in_use":
			// The other request is still running. Its answer comes back once it is done.
		default:
			return "", err
		}
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
	}
	if resp.ID == "" {
		return "", errors.New("stripe returned empty customer id")
	}
	return resp.ID, nil
}

func (c *HTTPStripeClient) CreateCheckoutSession(ctx context.Context, req StripeCheckoutSessionRequest) (*StripeCheckoutSessionResponse, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	qty := req.Quantity
	if qty < 1 {
		qty = 1
	}

	form := url.Values{}
	form.Set("mode", "subscription")
	form.Set("customer", req.CustomerID)
	form.Set("success_url", req.SuccessURL)
	form.Set("cancel_url", req.CancelURL)
	form.Set("line_items[0][price]", req.PriceID)
	form.Set("line_items[0][quantity]", strconv.Itoa(qty))
	form.Set("allow_promotion_codes", "true")
	if req.ClientReferenceID != "" {
		form.Set("client_reference_id", req.ClientReferenceID)
	}
	if req.TrialPeriodDays > 0 {
		form.Set("subscription_data[trial_period_days]", strconv.Itoa(req.TrialPeriodDays))
	}
	for k, v := range req.Metadata {
		form.Set("metadata["+k+"]", v)
		form.Set("subscription_data[metadata]["+k+"]", v)
	}

	var resp StripeCheckoutSessionResponse
	if err := c.do(ctx, http.MethodPost, "/v1/checkout/sessions", form, map[string]string{"Stripe-Version": stripeCheckoutAPIVersion}, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *HTTPStripeClient) CreateBillingPortalSession(ctx context.Context, customerID, returnURL, configuration string) (*StripePortalSessionResponse, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	form := url.Values{}
	form.Set("customer", customerID)
	if returnURL != "" {
		form.Set("return_url", returnURL)
	}
	if configuration != "" {
		form.Set("configuration", configuration)
	}

	var resp StripePortalSessionResponse
	if err := c.doFormRequest(ctx, http.MethodPost, "/v1/billing_portal/sessions", form, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *HTTPStripeClient) CreateSubscriptionUpdateSession(ctx context.Context, req StripeSubscriptionUpdateRequest) (*StripePortalSessionResponse, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	const flow = "flow_data[subscription_update_confirm]"
	form := url.Values{}
	form.Set("customer", req.CustomerID)
	if req.ReturnURL != "" {
		form.Set("return_url", req.ReturnURL)
	}
	if req.Configuration != "" {
		form.Set("configuration", req.Configuration)
	}
	form.Set("flow_data[type]", "subscription_update_confirm")
	form.Set(flow+"[subscription]", req.SubscriptionID)
	form.Set(flow+"[items][0][id]", req.ItemID)
	form.Set(flow+"[items][0][quantity]", strconv.Itoa(req.Quantity))
	if req.PriceID != "" {
		form.Set(flow+"[items][0][price]", req.PriceID)
	}
	if req.CompletedURL != "" {
		form.Set("flow_data[after_completion][type]", "redirect")
		form.Set("flow_data[after_completion][redirect][return_url]", req.CompletedURL)
	}

	var resp StripePortalSessionResponse
	if err := c.doFormRequest(ctx, http.MethodPost, "/v1/billing_portal/sessions", form, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *HTTPStripeClient) GetSubscription(ctx context.Context, subscriptionID string) (*StripeSubscriptionObject, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	var resp StripeSubscriptionObject
	if err := c.doFormRequest(ctx, http.MethodGet, "/v1/subscriptions/"+url.PathEscape(subscriptionID)+"?"+url.Values{"expand[]": {"latest_invoice"}}.Encode(), nil, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *HTTPStripeClient) ListSubscriptions(ctx context.Context, customerID string) ([]StripeSubscriptionObject, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	var resp struct {
		Data []StripeSubscriptionObject `json:"data"`
	}
	query := url.Values{"customer": {customerID}, "limit": {"100"}, "expand[]": {"data.latest_invoice.payment_intent"}}
	if err := c.doFormRequest(ctx, http.MethodGet, "/v1/subscriptions?"+query.Encode(), nil, &resp); err != nil {
		return nil, err
	}
	return slices.DeleteFunc(resp.Data, func(sub StripeSubscriptionObject) bool {
		return sub.Status == "canceled" || sub.neverPaid() && !sub.firstPaymentRunning()
	}), nil
}

func (c *HTTPStripeClient) ListOpenCheckoutSessions(ctx context.Context, customerID string) ([]StripeCheckoutSessionResponse, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	var resp struct {
		Data []StripeCheckoutSessionResponse `json:"data"`
	}
	query := url.Values{"customer": {customerID}, "status": {"open"}, "limit": {"100"}}
	if err := c.doFormRequest(ctx, http.MethodGet, "/v1/checkout/sessions?"+query.Encode(), nil, &resp); err != nil {
		return nil, err
	}
	return slices.DeleteFunc(resp.Data, func(session StripeCheckoutSessionResponse) bool {
		return session.Mode != "subscription"
	}), nil
}

func (c *HTTPStripeClient) ExpireCheckoutSession(ctx context.Context, sessionID string) error {
	if !c.IsConfigured() {
		return ErrStripeNotConfigured
	}
	return c.doFormRequest(ctx, http.MethodPost, "/v1/checkout/sessions/"+url.PathEscape(sessionID)+"/expire", url.Values{}, nil)
}

func (c *HTTPStripeClient) ListUnpaidInvoices(ctx context.Context, subscriptionID string) ([]StripeInvoice, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	// Without the filter Stripe would list the invoices of every customer.
	if subscriptionID == "" {
		return nil, errors.New("missing stripe subscription id")
	}
	var unpaid []StripeInvoice
	// An uncollectible invoice can still be paid: https://docs.stripe.com/invoicing/overview
	for _, status := range []string{"open", "uncollectible"} {
		var resp struct {
			Data []StripeInvoice `json:"data"`
		}
		query := url.Values{"subscription": {subscriptionID}, "status": {status}, "limit": {"100"}, "expand[]": {"data.payment_intent"}}
		if err := c.doFormRequest(ctx, http.MethodGet, "/v1/invoices?"+query.Encode(), nil, &resp); err != nil {
			return nil, err
		}
		unpaid = append(unpaid, resp.Data...)
	}
	return unpaid, nil
}

func (c *HTTPStripeClient) VoidInvoice(ctx context.Context, invoiceID string) error {
	if !c.IsConfigured() {
		return ErrStripeNotConfigured
	}
	return c.doFormRequest(ctx, http.MethodPost, "/v1/invoices/"+url.PathEscape(invoiceID)+"/void", url.Values{}, nil)
}

func (c *HTTPStripeClient) doFormRequest(ctx context.Context, method, path string, form url.Values, out interface{}) error {
	return c.do(ctx, method, path, form, nil, out)
}

func (c *HTTPStripeClient) do(ctx context.Context, method, path string, form url.Values, headers map[string]string, out interface{}) error {
	var bodyReader io.Reader
	if form != nil && method != http.MethodGet {
		bodyReader = strings.NewReader(form.Encode())
	}

	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bodyReader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.secretKey)
	req.Header.Set("Stripe-Version", stripeAPIVersion)
	if method != http.MethodGet {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}

	for name, value := range headers {
		req.Header.Set(name, value)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("stripe request failed: %w", err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return fmt.Errorf("failed to read stripe response: %w", err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var stripeErr struct {
			Error struct {
				Message string `json:"message"`
				Type    string `json:"type"`
				Code    string `json:"code"`
			} `json:"error"`
		}
		if json.Unmarshal(raw, &stripeErr) == nil && stripeErr.Error.Message != "" {
			return &StripeError{Status: resp.StatusCode, Code: stripeErr.Error.Code, Message: stripeErr.Error.Message}
		}
		return &StripeError{Status: resp.StatusCode, Message: string(raw)}
	}

	if out != nil {
		if err := json.Unmarshal(raw, out); err != nil {
			return fmt.Errorf("failed to decode stripe response: %w", err)
		}
	}
	return nil
}

// VerifyStripeWebhookSignature validates a Stripe-Signature header against the raw request payload.
func VerifyStripeWebhookSignature(payload []byte, sigHeader string, webhookSecret string, now time.Time) error {
	secret := strings.TrimSpace(webhookSecret)
	if secret == "" {
		return errors.New("stripe webhook secret is not configured")
	}
	if strings.TrimSpace(sigHeader) == "" {
		return errors.New("missing Stripe-Signature header")
	}

	var timestampStr string
	var signatures []string
	for _, part := range strings.Split(sigHeader, ",") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 {
			continue
		}
		switch kv[0] {
		case "t":
			timestampStr = kv[1]
		case "v1":
			signatures = append(signatures, kv[1])
		}
	}

	if timestampStr == "" || len(signatures) == 0 {
		return errors.New("invalid Stripe-Signature header format")
	}

	ts, err := strconv.ParseInt(timestampStr, 10, 64)
	if err != nil {
		return errors.New("invalid Stripe-Signature timestamp")
	}

	diff := now.Unix() - ts
	if diff < 0 {
		diff = -diff
	}
	if diff > 300 {
		return errors.New("stripe webhook timestamp outside tolerance window")
	}

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestampStr))
	mac.Write([]byte("."))
	mac.Write(payload)
	expected := mac.Sum(nil)

	for _, sigHex := range signatures {
		sigBytes, err := hex.DecodeString(sigHex)
		if err != nil {
			continue
		}
		if hmac.Equal(expected, sigBytes) {
			return nil
		}
	}

	return errors.New("stripe webhook signature mismatch")
}
