package websocket

import (
	"testing"
)

// 验证同步注册：RegisterClientSync 返回后，连接已立即可路由（GetUserClients 可见）。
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

// 验证注册成功后 SendToUser 能立即投递（事件不被静默丢弃）。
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

// 验证 SendToUserNewest 只投递到最新注册的连接，旧连接不会收到同一指令。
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

// 验证最新连接已关闭时回退到上一个活跃连接，且仍然只投递一份。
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

// 验证没有任何可用连接时 SendToUserNewest 返回 false。
func TestHubSendToUserNewestWithoutConnectionsReturnsFalse(t *testing.T) {
	hub := NewHub()

	if ok := hub.SendToUserNewest("42", []byte("cmd")); ok {
		t.Fatal("expected SendToUserNewest to return false when the user has no connection")
	}
}
