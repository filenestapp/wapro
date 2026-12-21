package websocket

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type pendingResponse struct {
	userID   string
	user     *models.User
	client   *Client
	response chan *Message
}

func (h *Handler) registerPendingResponse(id string, pending *pendingResponse) func() {
	h.pendingRequestsMu.Lock()
	h.pendingRequests[id] = pending
	h.pendingRequestsMu.Unlock()
	return func() {
		h.pendingRequestsMu.Lock()
		delete(h.pendingRequests, id)
		h.pendingRequestsMu.Unlock()
	}
}

func sameSocketCredential(expected, current *models.User) bool {
	return expected.ID == current.ID && expected.TenantID == current.TenantID &&
		expected.CredentialVersion == current.CredentialVersion && expected.ExternalID == current.ExternalID &&
		expected.Phone == current.Phone
}

func (h *Handler) socketCredentialValid(client *Client) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	// A failed lookup is not proof of revocation. Retry on the next ping.
	// Commands and confirmations below still require a verified principal.
	_, err := h.authenticateSocket(ctx, client)
	return !errors.Is(err, services.ErrInvalidToken)
}

func (h *Handler) currentSocketUser(ctx context.Context, client *Client) *models.User {
	user, _ := h.authenticateSocket(ctx, client)
	return user
}

func (h *Handler) authenticateSocket(ctx context.Context, client *Client) (*models.User, error) {
	raw, _ := client.GetMetadata("token")
	token, _ := raw.(string)
	if token == "" || h.auth == nil {
		return nil, services.ErrInvalidToken
	}
	user, _, err := h.auth.AuthenticateToken(ctx, token)
	if err != nil {
		return nil, err
	}
	if user == nil || strconv.FormatUint(uint64(user.ID), 10) != client.UserID {
		return nil, services.ErrInvalidToken
	}
	if snapshot, ok := client.GetMetadata("upgradePrincipal"); ok {
		expected, ok := snapshot.(models.User)
		if !ok || !sameSocketCredential(&expected, user) {
			return nil, services.ErrInvalidToken
		}
	}
	return user, nil
}

func (h *Handler) deliverPendingResponse(client *Client, msg *Message) {
	h.pendingRequestsMu.RLock()
	pending := h.pendingRequests[msg.ID]
	h.pendingRequestsMu.RUnlock()
	if pending == nil || pending.userID != client.UserID || (pending.client != nil && pending.client != client) {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	current := h.currentSocketUser(ctx, client)
	if current == nil || (pending.user != nil && !sameSocketCredential(pending.user, current)) {
		if pending.client == nil {
			return
		}
		msg = NewResponse(msg.ID, false, nil, "Credentials changed")
	}
	// The channel is never closed. A late or duplicate reply cannot block the socket.
	select {
	case pending.response <- msg:
	default:
	}
}
