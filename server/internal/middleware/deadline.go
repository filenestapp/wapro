package middleware

import (
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

// ExtendDeadline pushes the read/write deadlines of the current connection further out than
// the server-wide APP_READ_TIMEOUT / APP_WRITE_TIMEOUT, so a slow endpoint can finish without
// raising the timeout for every other request. Register it per route.
//
// budget is what is left for the whole handler chain (reading the request body, downstream
// calls, writing the response), not an extra grace period after the global timeout, so it must
// cover the slowest legitimate path of the endpoint.
func ExtendDeadline(budget time.Duration) gin.HandlerFunc {
	return func(c *gin.Context) {
		ExtendRequestDeadline(c, budget)
		c.Next()
	}
}

// ExtendRequestDeadline does the same from inside a handler.
func ExtendRequestDeadline(c *gin.Context, budget time.Duration) {
	controller := http.NewResponseController(c.Writer)
	deadline := time.Now().Add(budget)
	// Requests relayed over the WebSocket have no connection of their own, so nothing to extend.
	if err := controller.SetWriteDeadline(deadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
		log.Printf("[ExtendDeadline] failed to extend write deadline for %s: %v", c.FullPath(), err)
	}
	// The body (for example a base64 attachment) is usually read inside the handler,
	// so the read side needs the same extension. An expired read deadline also cancels
	// the context of a request that is still being answered.
	if err := controller.SetReadDeadline(deadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
		log.Printf("[ExtendDeadline] failed to extend read deadline for %s: %v", c.FullPath(), err)
	}
}
