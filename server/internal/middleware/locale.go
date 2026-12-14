package middleware

import (
    "strings"

    "github.com/gin-gonic/gin"

    "github.com/wa-plus/wa-plus-extension/server/internal/config"
)

// LocaleDetector extracts locale preference from headers, query or defaults.
func LocaleDetector(cfg *config.Config) gin.HandlerFunc {
    return func(c *gin.Context) {
        locale := c.GetHeader(cfg.App.LocaleHeader)
        if locale == "" {
            locale = c.Query("lang")
        }
        if locale == "" {
            locale = cfg.App.DefaultLocale
        }
        // Remove q= weighting if Accept-Language used
        if strings.Contains(locale, ";") {
            locale = strings.Split(locale, ";")[0]
        }
        c.Set(string(LocaleContextKey), locale)
        c.Next()
    }
}

