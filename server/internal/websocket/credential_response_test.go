package websocket

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type socketCredentialUsers struct {
	repositories.UserRepository
	mu        sync.Mutex
	user      models.User
	lookupErr error
}

func (r *socketCredentialUsers) FindByID(_ context.Context, id uint) (*models.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.lookupErr != nil {
		return nil, r.lookupErr
	}
	if id != r.user.ID {
		return nil, errors.New("unknown fixture user")
	}
	user := r.user
	return &user, nil
}

func TestWhatsAppPendingResponseUsesLiveIssuance(t *testing.T) {
	for _, rotate := range []bool{false, true} {
		name := "unaffected profile"
		if rotate {
			name = "credential rotated"
		}
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			repo := &socketCredentialUsers{user: models.User{BaseModel: models.BaseModel{ID: 7}, Status: "active", ExternalID: "fixture@c.us"}}
			auth := services.NewAuthService(repo, nil, nil, t.Name(), time.Hour, time.Hour, 0)
			token, err := auth.GenerateToken(7, 0)
			if err != nil {
				t.Fatal(err)
			}
			h := NewHandler(auth, nil)
			socket := NewClient(h.hub, nil, "7")
			socket.SetMetadata("token", token)
			h.hub.RegisterClientSync(socket)
			principal, _, err := auth.AuthenticateToken(ctx, token)
			if err != nil {
				t.Fatal(err)
			}
			socket.SetMetadata("upgradePrincipal", *principal)
			result := make(chan error, 1)
			go func() {
				_, err := h.SendWhatsAppCommandForUser(ctx, principal, map[string]interface{}{"function": "fixture"})
				result <- err
			}()
			var requestID string
			select {
			case raw := <-socket.Send:
				msg, err := ParseMessage(raw)
				if err != nil {
					t.Fatal(err)
				}
				requestID = msg.Data.(map[string]interface{})["requestId"].(string)
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			otherSocket := NewClient(h.hub, nil, "7")
			otherSocket.SetMetadata("token", token)
			h.deliverPendingResponse(otherSocket, NewResponse(requestID, false, nil, "wrong connection"))
			repo.mu.Lock()
			if rotate {
				repo.user.CredentialVersion++
			} else {
				repo.user.DisplayName = "Renamed"
			}
			repo.mu.Unlock()
			h.deliverPendingResponse(socket, NewResponse(requestID, true, "confirmed", ""))
			select {
			case err := <-result:
				if (!rotate && err != nil) || (rotate && !errors.Is(err, services.ErrInvalidToken)) {
					t.Fatalf("unexpected confirmation result: %v", err)
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			// A duplicate reply after cleanup has nowhere to go.
			h.deliverPendingResponse(socket, NewResponse(requestID, true, nil, ""))
		})
	}
}

func TestWhatsAppIdleCredentialHeartbeat(t *testing.T) {
	repo := &socketCredentialUsers{user: models.User{BaseModel: models.BaseModel{ID: 7}, Status: "active"}}
	auth := services.NewAuthService(repo, nil, nil, t.Name(), time.Hour, time.Hour, 0)
	token, err := auth.GenerateToken(7, 0)
	if err != nil {
		t.Fatal(err)
	}
	principal, _, err := auth.AuthenticateToken(context.Background(), token)
	if err != nil {
		t.Fatal(err)
	}
	h := &Handler{auth: auth}
	ticks := make(chan time.Time, 2)
	stopped := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(stopped)
		var upgrade websocket.Upgrader
		conn, err := upgrade.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		client := NewClient(nil, conn, "7")
		client.SetMetadata("token", token)
		client.SetMetadata("upgradePrincipal", *principal)
		client.credentialValid = h.socketCredentialValid
		client.writePump(ticks)
	}))
	defer server.Close()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	deadline := time.Now().Add(4 * time.Second)
	if err := conn.SetReadDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	pings := 0
	conn.SetPingHandler(func(string) error {
		pings++
		repo.mu.Lock()
		repo.user.CredentialVersion++
		repo.mu.Unlock()
		ticks <- time.Now()
		return nil
	})
	repo.mu.Lock()
	repo.user.DisplayName = "Updated"
	repo.mu.Unlock()
	ticks <- time.Now()
	if _, _, err := conn.ReadMessage(); err == nil || pings != 1 || !time.Now().Before(deadline) {
		t.Fatalf("expected a live profile ping and disconnect after rotation, pings=%d, err=%v", pings, err)
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("stale socket writer remained active")
	}
}

func TestSocketUpgradeAndTemporaryLookupFailure(t *testing.T) {
	for _, kind := range []string{"bare", "bearer", "query"} {
		t.Run(kind, func(t *testing.T) {
			repo := &socketCredentialUsers{user: models.User{BaseModel: models.BaseModel{ID: 7}, Status: "active"}}
			auth := services.NewAuthService(repo, nil, nil, t.Name(), time.Hour, time.Hour, 0)
			token, err := auth.GenerateToken(7, 0)
			if err != nil {
				t.Fatal(err)
			}
			engine := gin.New()
			h := NewHandler(auth, engine)
			// Production mounts the routes on the secured /api group, whose
			// AuthResolver takes a query token only on the upgrade route.
			h.RegisterRoutes(engine.Group("/api", middleware.AuthResolver(auth)))
			server := httptest.NewServer(engine)
			defer server.Close()
			headers := http.Header{}
			url := "ws" + strings.TrimPrefix(server.URL, "http") + "/api/ws"
			switch kind {
			case "bare":
				headers.Set("Authorization", token)
				url += "?token=ignored"
			case "bearer":
				headers.Set("Authorization", "bEaReR "+token)
			case "query":
				url += "?token=" + token
			}
			conn, _, err := websocket.DefaultDialer.Dial(url, headers)
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			for len(h.hub.GetUserClients("7")) == 0 {
				select {
				case <-ctx.Done():
					t.Fatal("missing upgraded client")
				case <-time.After(time.Millisecond):
				}
			}
			client := h.hub.GetUserClients("7")[0]
			if !client.credentialValid(client) || h.currentSocketUser(ctx, client) == nil {
				t.Fatal("valid upgrade was lost")
			}
			repo.mu.Lock()
			repo.lookupErr = context.DeadlineExceeded
			repo.mu.Unlock()
			if !client.credentialValid(client) {
				t.Fatal("transient lookup disconnected the socket")
			}
			if h.currentSocketUser(ctx, client) != nil {
				t.Fatal("unverified principal accepted for a command")
			}
			repo.mu.Lock()
			repo.lookupErr = nil
			repo.mu.Unlock()
			if h.currentSocketUser(ctx, client) == nil {
				t.Fatal("connection did not recover")
			}
			repo.mu.Lock()
			repo.user.CredentialVersion++
			repo.mu.Unlock()
			if client.credentialValid(client) {
				t.Fatal("revoked token retained the socket")
			}
		})
	}
}
