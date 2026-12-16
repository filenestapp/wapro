package websocket

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/go-redis/redis/v8"
)

// Synchronous registration immediately exposes the connection.
func TestHubRegisterClientSyncMakesClientImmediatelyVisible(t *testing.T) {
	hub := NewHub()
	go hub.Run()

	client := &Client{ID: "client-1", UserID: "42", Send: make(chan []byte, 16)}

	hub.RegisterClientSync(client)

	clients := hub.GetUserClients("42")
	if len(clients) != 1 || clients[0] != client {
		t.Fatalf("expected client to be immediately visible after RegisterClientSync, got %v", clients)
	}
}

// The first message after registration must be delivered.
func TestHubRegisterClientSyncThenSendToUserDelivers(t *testing.T) {
	hub := NewHub()
	go hub.Run()

	client := &Client{ID: "client-1", UserID: "42", Send: make(chan []byte, 16)}

	hub.RegisterClientSync(client)

	hub.SendToUser("42", []byte("hello"))

	select {
	case msg := <-client.Send:
		if string(msg) != "hello" {
			t.Fatalf("unexpected message: %s", string(msg))
		}
	default:
		t.Fatal("expected message to be delivered to client after RegisterClientSync")
	}
}

// Only the most recently registered client receives a single-execution command.
func TestHubSendToUserNewestDeliversOnlyToNewestClient(t *testing.T) {
	hub := NewHub()
	go hub.Run()

	older := &Client{ID: "client-old", UserID: "42", Send: make(chan []byte, 16)}
	newer := &Client{ID: "client-new", UserID: "42", Send: make(chan []byte, 16)}

	hub.RegisterClientSync(older)
	hub.RegisterClientSync(newer)

	if ok := hub.SendToUserNewest("42", []byte("cmd")); !ok {
		t.Fatal("expected SendToUserNewest to deliver to the newest client")
	}

	select {
	case msg := <-newer.Send:
		if string(msg) != "cmd" {
			t.Fatalf("unexpected message on newest client: %s", string(msg))
		}
	default:
		t.Fatal("expected newest client to receive the message")
	}

	select {
	case msg := <-older.Send:
		t.Fatalf("older client must not receive the message, got: %s", string(msg))
	default:
	}
}

// If the newest client closes, deliver once to the next active client.
func TestHubSendToUserNewestSkipsClosedNewestClient(t *testing.T) {
	hub := NewHub()
	go hub.Run()

	older := &Client{ID: "client-old", UserID: "42", Send: make(chan []byte, 16)}
	newer := &Client{ID: "client-new", UserID: "42", Send: make(chan []byte, 16)}

	hub.RegisterClientSync(older)
	hub.RegisterClientSync(newer)
	newer.Close()

	if ok := hub.SendToUserNewest("42", []byte("cmd")); !ok {
		t.Fatal("expected SendToUserNewest to fall back to the older active client")
	}

	select {
	case msg := <-older.Send:
		if string(msg) != "cmd" {
			t.Fatalf("unexpected message on older client: %s", string(msg))
		}
	default:
		t.Fatal("expected older active client to receive the message")
	}
}

// No connection can accept the command.
func TestHubSendToUserNewestWithoutConnectionsReturnsFalse(t *testing.T) {
	hub := NewHub()

	if ok := hub.SendToUserNewest("42", []byte("cmd")); ok {
		t.Fatal("expected SendToUserNewest to return false when the user has no connection")
	}
}

func TestHubConcurrentConnectionsAndDelivery(t *testing.T) {
	h := NewHub()
	const iterations = 100
	stable := &Client{ID: "stable", UserID: "42", Send: make(chan []byte, iterations*3)}
	h.registerClient(stable)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for worker := range 2 {
		wg.Go(func() {
			<-start
			for i := range 20 {
				client := &Client{ID: fmt.Sprintf("%d-%d", worker, i), UserID: "42", Send: make(chan []byte, iterations*3)}
				h.registerClient(client)
				if i%2 == 0 {
					client.Close()
				}
				h.unregisterClient(client)
			}
		})
	}
	wg.Go(func() {
		<-start
		for range iterations {
			h.SendToUser("42", []byte("all"))
			h.broadcastMessage([]byte("broadcast"))
			if !h.SendToUserNewest("42", []byte("one")) {
				t.Error("expected at least one active client")
			}
		}
	})
	wg.Go(func() {
		<-start
		for range iterations {
			if n := h.GetClientCount(); n < 1 || n > 3 {
				t.Errorf("unexpected client count %d", n)
			}
			if len(h.GetUserClients("42")) == 0 || len(h.GetOnlineUserIDs()) != 1 {
				t.Error("lost the stable connection")
			}
		}
	})
	close(start)
	wg.Wait()
	if h.GetClientCount() != 1 || len(h.GetUserClients("42")) != 1 || len(stable.Send) < 2*iterations {
		t.Fatal("incorrect client indexes or missing deliveries after concurrent disconnects")
	}
	h.unregisterClient(stable)
	if h.GetClientCount() != 0 || len(h.GetOnlineUserIDs()) != 0 {
		t.Fatal("client indexes were not cleared")
	}
}

func TestHubFullBufferDoesNotBlockOtherClients(t *testing.T) {
	h := NewHub()
	older := &Client{UserID: "42", Send: make(chan []byte, 2)}
	full := &Client{UserID: "42", Send: make(chan []byte, 1)}
	full.Send <- []byte("busy")
	h.registerClient(older)
	h.registerClient(full)
	h.SendToUser("42", []byte("all"))
	if !h.SendToUserNewest("42", []byte("one")) || len(older.Send) != 2 || len(full.Send) != 1 {
		t.Fatal("a full client blocked delivery to an available connection")
	}
}

// relayBroker implements just SUBSCRIBE and PUBLISH over in-memory pipes.
// This exercises the real go-redis acknowledgement, message and close paths.
type relayBroker struct {
	mu        sync.Mutex
	subs      map[net.Conn]bool
	published int
	closed    chan struct{}
}

func (b *relayBroker) dial(_ context.Context, _, _ string) (net.Conn, error) {
	client, server := net.Pipe()
	go b.serve(server)
	return client, nil
}

func (b *relayBroker) serve(conn net.Conn) {
	defer conn.Close()
	reader := bufio.NewReader(conn)
	for {
		var n int
		if _, err := fmt.Fscanf(reader, "*%d\r\n", &n); err != nil {
			return
		}
		args := make([]string, n)
		for i := range args {
			var size int
			if _, err := fmt.Fscanf(reader, "$%d\r\n", &size); err != nil {
				return
			}
			data := make([]byte, size+2)
			if _, err := io.ReadFull(reader, data); err != nil {
				return
			}
			args[i] = string(data[:size])
		}
		if len(args) < 2 || args[1] != relayChannel {
			return
		}
		switch args[0] {
		case "subscribe":
			b.mu.Lock()
			b.subs[conn] = true
			fmt.Fprintf(conn, "*3\r\n$9\r\nsubscribe\r\n$%d\r\n%s\r\n:1\r\n", len(relayChannel), relayChannel)
			b.mu.Unlock()
			defer func() {
				b.mu.Lock()
				delete(b.subs, conn)
				b.mu.Unlock()
				b.closed <- struct{}{}
			}()
		case "publish":
			b.mu.Lock()
			b.published++
			for sub := range b.subs {
				fmt.Fprintf(sub, "*3\r\n$7\r\nmessage\r\n$%d\r\n%s\r\n$%d\r\n%s\r\n", len(relayChannel), relayChannel, len(args[2]), args[2])
			}
			fmt.Fprintf(conn, ":%d\r\n", len(b.subs))
			b.mu.Unlock()
		default:
			return
		}
	}
}

func expectHubMessage(t *testing.T, client *Client, want []byte) {
	t.Helper()
	select {
	case got, ok := <-client.Send:
		if !ok || !bytes.Equal(got, want) {
			t.Fatalf("client %s received %q, want %q", client.ID, got, want)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("client %s timed out waiting for %q", client.ID, want)
	}
}

func TestHubPubSubRelayAndSelfEcho(t *testing.T) {
	broker := &relayBroker{subs: make(map[net.Conn]bool), closed: make(chan struct{}, 2)}
	client := redis.NewClient(&redis.Options{Dialer: broker.dial, MaxRetries: -1})
	t.Cleanup(func() { client.Close() })
	a, b := NewHub(), NewHub()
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

	local := NewClient(a, nil, "42")
	remote := NewClient(b, nil, "42")
	other := NewClient(b, nil, "99")
	a.registerClient(local)
	b.registerClient(remote)
	b.registerClient(other)

	if err := client.Publish(ctx, relayChannel, "malformed").Err(); err != nil {
		t.Fatal(err)
	}
	payload := []byte{0, 255, '\n', 'x'}
	a.SendToUser("42", payload)
	expectHubMessage(t, local, payload)
	expectHubMessage(t, remote, payload)

	// Later deliveries on the same subscription prove earlier echoes were
	// processed before checking for duplicates, without sleeps.
	b.SendToUser("42", []byte("reply"))
	expectHubMessage(t, remote, []byte("reply"))
	expectHubMessage(t, local, []byte("reply"))
	a.SendToUserNewest("42", []byte("local only"))
	expectHubMessage(t, local, []byte("local only"))
	a.SendToUser("99", []byte("remote only"))
	expectHubMessage(t, other, []byte("remote only"))
	if len(remote.Send) != 0 || len(local.Send) != 0 {
		t.Fatal("unexpected duplicate or wrong-user delivery")
	}

	cancel()
	waitClosed := func() {
		t.Helper()
		select {
		case <-broker.closed:
		case <-time.After(2 * time.Second):
			t.Fatal("subscription was not closed")
		}
	}
	waitClosed()
	a.StopPubSub()
	b.StopPubSub()
	waitClosed()
	b.StopPubSub()
	a.SendToUser("42", []byte("after stop"))
	expectHubMessage(t, local, []byte("after stop"))
	broker.mu.Lock()
	defer broker.mu.Unlock()
	if len(broker.subs) != 0 || broker.published != 4 {
		t.Fatalf("unexpected relay state: subscriptions=%d publications=%d", len(broker.subs), broker.published)
	}
}

func TestHubPubSubRestartFiltersInFlightEcho(t *testing.T) {
	broker := &relayBroker{subs: make(map[net.Conn]bool), closed: make(chan struct{}, 2)}
	client := redis.NewClient(&redis.Options{Dialer: broker.dial, MaxRetries: -1})
	defer client.Close()
	h := NewHub()
	ctx := t.Context()
	if err := h.StartPubSub(ctx, client); err != nil {
		t.Fatal(err)
	}
	originalID := h.instanceID
	h.StopPubSub()
	if err := h.StartPubSub(ctx, client); err != nil {
		t.Fatal(err)
	}
	defer h.StopPubSub()
	c := NewClient(h, nil, "42")
	h.registerClient(c)
	for _, envelope := range []relayMessage{
		{InstanceID: originalID, UserID: "42", Message: []byte("delayed echo")},
		{InstanceID: "another-hub", UserID: "42", Message: []byte("remote")},
	} {
		payload, err := json.Marshal(envelope)
		if err != nil {
			t.Fatal(err)
		}
		if err := client.Publish(ctx, relayChannel, payload).Err(); err != nil {
			t.Fatal(err)
		}
	}
	expectHubMessage(t, c, []byte("remote"))
}

func TestHubPubSubStartupFailureKeepsLocalDelivery(t *testing.T) {
	h := NewHub()
	client := redis.NewClient(&redis.Options{
		Dialer: func(context.Context, string, string) (net.Conn, error) {
			return nil, io.ErrClosedPipe
		},
		MaxRetries: -1,
	})
	defer client.Close()
	if err := h.StartPubSub(t.Context(), client); err == nil {
		t.Fatal("expected a Redis subscription error")
	}
	h.StopPubSub()
	c := NewClient(h, nil, "42")
	h.registerClient(c)
	h.SendToUser("42", []byte("still local"))
	expectHubMessage(t, c, []byte("still local"))
}
