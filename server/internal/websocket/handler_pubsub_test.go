package websocket

import (
	"context"
	"net"
	"testing"

	"github.com/go-redis/redis/v8"
)

func TestHandlerPubSubGuards(t *testing.T) {
	var nilHandler *Handler
	if err := nilHandler.StartPubSub(t.Context(), nil); err == nil {
		t.Fatal("expected error for nil handler")
	}
	nilHandler.StopPubSub()

	emptyHandler := &Handler{}
	if err := emptyHandler.StartPubSub(t.Context(), nil); err == nil {
		t.Fatal("expected error for handler without hub")
	}
	emptyHandler.StopPubSub()

	h := NewHandler(nil, nil)
	if err := h.StartPubSub(t.Context(), nil); err == nil {
		t.Fatal("expected error for nil redis client")
	}
	h.StopPubSub()
}

func TestHandlerPubSubRelayAcrossHandlers(t *testing.T) {
	broker := &relayBroker{subs: make(map[net.Conn]bool), closed: make(chan struct{}, 2)}
	client := redis.NewClient(&redis.Options{Dialer: broker.dial, MaxRetries: -1})
	t.Cleanup(func() { client.Close() })

	a := NewHandler(nil, nil)
	b := NewHandler(nil, nil)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	if err := a.StartPubSub(ctx, client); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(a.StopPubSub)

	if err := b.StartPubSub(t.Context(), client); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.StopPubSub)

	local := NewClient(a.hub, nil, "42")
	remote := NewClient(b.hub, nil, "42")
	a.hub.RegisterClientSync(local)
	b.hub.RegisterClientSync(remote)

	a.hub.SendToUser("42", []byte("cross-pod"))
	expectHubMessage(t, local, []byte("cross-pod"))
	expectHubMessage(t, remote, []byte("cross-pod"))

	a.StopPubSub()
	b.StopPubSub()
}
