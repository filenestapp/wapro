package services

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"testing"
	"time"
)

func signStripePayloadForTest(payload []byte, secret string, ts int64) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(fmt.Sprintf("%d.", ts)))
	mac.Write(payload)
	return fmt.Sprintf("t=%d,v1=%s", ts, hex.EncodeToString(mac.Sum(nil)))
}

func TestVerifyStripeWebhookSignature(t *testing.T) {
	now := time.Unix(1700000000, 0).UTC()
	payload := []byte(`{"id":"evt_1","type":"invoice.paid"}`)
	secret := "whsec_test_secret"

	validHeader := signStripePayloadForTest(payload, secret, now.Unix())
	if err := VerifyStripeWebhookSignature(payload, validHeader, secret, now); err != nil {
		t.Fatalf("expected valid signature to succeed, got: %v", err)
	}

	// Tampered payload
	if err := VerifyStripeWebhookSignature([]byte(`{"id":"evt_2"}`), validHeader, secret, now); err == nil {
		t.Fatalf("expected tampered payload to fail verification")
	}

	// Expired timestamp (>5 min)
	oldHeader := signStripePayloadForTest(payload, secret, now.Unix()-301)
	if err := VerifyStripeWebhookSignature(payload, oldHeader, secret, now); err == nil {
		t.Fatalf("expected expired timestamp to fail verification")
	}

	// Missing secret
	if err := VerifyStripeWebhookSignature(payload, validHeader, "", now); err == nil {
		t.Fatalf("expected empty webhook secret to fail verification")
	}

	// Multiple v1 entries (key rotation)
	v1Part := strings.Split(validHeader, "v1=")[1]
	rotated := fmt.Sprintf("t=%d,v1=deadbeef,v1=%s", now.Unix(), v1Part)
	if err := VerifyStripeWebhookSignature(payload, rotated, secret, now); err != nil {
		t.Fatalf("expected matching second v1 signature to succeed, got: %v", err)
	}
}
