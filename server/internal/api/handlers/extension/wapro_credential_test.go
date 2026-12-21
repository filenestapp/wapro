package extension

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/go-redis/redis/v8"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestWhatsAppOTPKeyUsesCredentialAndBinding(t *testing.T) {
	original := models.User{BaseModel: models.BaseModel{ID: 7}, TenantID: 2, ExternalID: "seat@c.us", Phone: "1000"}
	key := whatsappOTPKey(&original)
	profile := original
	profile.DisplayName = "Updated"
	if whatsappOTPKey(&profile) != key {
		t.Fatal("unaffected profile lost its proof")
	}
	for _, change := range []func(*models.User){
		func(u *models.User) { u.CredentialVersion++ },
		func(u *models.User) { u.TenantID++ },
		func(u *models.User) { u.ExternalID = "other@c.us" },
		func(u *models.User) { u.Phone = "2000" },
	} {
		user := original
		change(&user)
		if whatsappOTPKey(&user) == key {
			t.Fatal("changed identity retained its proof")
		}
	}
}

func TestWhatsAppOTPAtomicConsumptionRedis(t *testing.T) {
	socket := os.Getenv("WAPRO_178_TEST_REDIS_SOCKET")
	if socket == "" {
		t.Skip("requires an isolated Redis Unix socket")
	}
	info, err := os.Stat(socket)
	if err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Fatal("expected a Unix socket")
	}
	cache := redis.NewClient(&redis.Options{Network: "unix", Addr: socket})
	t.Cleanup(func() { cache.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	user := models.User{BaseModel: models.BaseModel{ID: 7}, TenantID: 2, ExternalID: "seat@c.us", Phone: "1000"}
	keys := []string{whatsappOTPKey(&user)}
	ttl := whatsappOTPDuration.Milliseconds()
	run := func(script *redis.Script, args ...interface{}) int {
		t.Helper()
		result, err := script.Run(ctx, cache, keys, args...).Int()
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	run(issueWhatsAppOTP, "123456", "older", ttl)
	if run(consumeWhatsAppOTP, "123456") != 0 {
		t.Fatal("confirmation ran before delivery")
	}
	run(issueWhatsAppOTP, "654321", "newer", ttl)
	if run(activateWhatsAppOTP, "older", ttl) != 0 || run(activateWhatsAppOTP, "newer", ttl) != 1 {
		t.Fatal("stale delivery activated a replaced issuance")
	}
	user.CredentialVersion++
	rotated, err := consumeWhatsAppOTP.Run(ctx, cache, []string{whatsappOTPKey(&user)}, "654321").Int()
	if err != nil || rotated != 0 {
		t.Fatalf("old proof confirmed after rotation: %d %v", rotated, err)
	}

	start := make(chan struct{})
	type result struct {
		status int
		err    error
	}
	done := make(chan result, 2)
	for i := 0; i < 2; i++ {
		go func() {
			<-start
			n, err := consumeWhatsAppOTP.Run(ctx, cache, keys, "654321").Int()
			done <- result{n, err}
		}()
	}
	close(start)
	var confirmed int
	for i := 0; i < 2; i++ {
		out := <-done
		if out.err != nil {
			t.Fatal(out.err)
		}
		confirmed += out.status
	}
	if confirmed != 1 || cache.Exists(ctx, keys...).Val() != 0 {
		t.Fatal("proof was not consumed exactly once")
	}
	run(issueWhatsAppOTP, "654321", "limited", ttl)
	run(activateWhatsAppOTP, "limited", ttl)
	for i := 0; i < 4; i++ {
		if run(consumeWhatsAppOTP, "wrong") != 2 {
			t.Fatal("attempt count advanced too quickly")
		}
	}
	if run(consumeWhatsAppOTP, "wrong") != 3 || run(consumeWhatsAppOTP, "654321") != 0 {
		t.Fatal("exhausted proof could still be used")
	}
}
