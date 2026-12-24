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
	"strconv"
	"strings"
	"time"
)

const stripeAPIVersion = "2024-06-20"

// StripeClient abstracts Stripe HTTP Billing operations for testability.
type StripeClient interface {
	IsConfigured() bool
	CreateCustomer(ctx context.Context, email, name string, tenantID uint) (string, error)
	CreateCheckoutSession(ctx context.Context, req StripeCheckoutSessionRequest) (*StripeCheckoutSessionResponse, error)
	CreateBillingPortalSession(ctx context.Context, customerID, returnURL string) (*StripePortalSessionResponse, error)
	// CreateSeatUpdateSession opens the Stripe page where the customer confirms a new quantity.
	CreateSeatUpdateSession(ctx context.Context, req StripeSeatUpdateRequest) (*StripePortalSessionResponse, error)
	GetSubscription(ctx context.Context, subscriptionID string) (*StripeSubscriptionObject, error)
}

type StripeSeatUpdateRequest struct {
	CustomerID     string
	SubscriptionID string
	ItemID         string
	Quantity       int
	ReturnURL      string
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
	ID  string `json:"id"`
	URL string `json:"url"`
}

type StripePortalSessionResponse struct {
	ID  string `json:"id"`
	URL string `json:"url"`
}

type StripeSubscriptionObject struct {
	ID                string            `json:"id"`
	Customer          string            `json:"customer"`
	Status            string            `json:"status"`
	CurrentPeriodStart int64            `json:"current_period_start"`
	CurrentPeriodEnd  int64             `json:"current_period_end"`
	TrialEnd          *int64            `json:"trial_end"`
	CancelAtPeriodEnd bool              `json:"cancel_at_period_end"`
	Metadata          map[string]string `json:"metadata"`
	// Schedule is the ID of the schedule that holds a change for the end of the billing period.
	Schedule string `json:"schedule"`
	Items    struct {
		Data []StripeSubscriptionItem `json:"data"`
	} `json:"items"`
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
	if err := c.doFormRequest(ctx, http.MethodPost, "/v1/customers", form, &resp); err != nil {
		return "", err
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
	if err := c.doFormRequest(ctx, http.MethodPost, "/v1/checkout/sessions", form, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *HTTPStripeClient) CreateBillingPortalSession(ctx context.Context, customerID, returnURL string) (*StripePortalSessionResponse, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	form := url.Values{}
	form.Set("customer", customerID)
	if returnURL != "" {
		form.Set("return_url", returnURL)
	}

	var resp StripePortalSessionResponse
	if err := c.doFormRequest(ctx, http.MethodPost, "/v1/billing_portal/sessions", form, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *HTTPStripeClient) CreateSeatUpdateSession(ctx context.Context, req StripeSeatUpdateRequest) (*StripePortalSessionResponse, error) {
	if !c.IsConfigured() {
		return nil, ErrStripeNotConfigured
	}
	const flow = "flow_data[subscription_update_confirm]"
	form := url.Values{}
	form.Set("customer", req.CustomerID)
	if req.ReturnURL != "" {
		form.Set("return_url", req.ReturnURL)
	}
	form.Set("flow_data[type]", "subscription_update_confirm")
	form.Set(flow+"[subscription]", req.SubscriptionID)
	form.Set(flow+"[items][0][id]", req.ItemID)
	form.Set(flow+"[items][0][quantity]", strconv.Itoa(req.Quantity))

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
	if err := c.doFormRequest(ctx, http.MethodGet, "/v1/subscriptions/"+url.PathEscape(subscriptionID), nil, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *HTTPStripeClient) doFormRequest(ctx context.Context, method, path string, form url.Values, out interface{}) error {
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
			return fmt.Errorf("stripe error (%d): %s", resp.StatusCode, stripeErr.Error.Message)
		}
		return fmt.Errorf("stripe HTTP %d: %s", resp.StatusCode, string(raw))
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
