package middleware

import (
	"log"
	"net/url"

	"github.com/gin-gonic/gin"
)

// PathParamsDecoder is a middleware that automatically URL-decodes path parameters
// This handles cases where path parameters contain special characters like @ (encoded as %40)
func PathParamsDecoder() gin.HandlerFunc {
	return func(c *gin.Context) {
		// Decode all path parameters
		for i, param := range c.Params {
			// Try to URL decode the parameter value
			if unescaped, err := url.PathUnescape(param.Value); err == nil {
				// Only update if decoding actually changed something
				if unescaped != param.Value {
					log.Printf("[PathParamsDecoder] Decoded param[%s]: %s → %s", param.Key, param.Value, unescaped)
					c.Params[i].Value = unescaped
				}
			}
		}
		c.Next()
	}
}
