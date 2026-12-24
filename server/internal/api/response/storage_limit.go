package response

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// StorageLimitReached answers a *repositories.StorageLimitError, and returns false for any other error.
func StorageLimitReached(c *gin.Context, err error) bool {
	var full *repositories.StorageLimitError
	if !errors.As(err, &full) {
		return false
	}
	c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
		"code":       "STORAGE_LIMIT_REACHED",
		"usedBytes":  full.UsedBytes,
		"limitBytes": full.LimitBytes,
		"message":    "The cloud storage of your plan has no room for this file.",
	})
	return true
}
