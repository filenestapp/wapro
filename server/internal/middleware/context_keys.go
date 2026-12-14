package middleware

type contextKey string

const (
    TenantContextKey contextKey = "tenantID"
    LocaleContextKey contextKey = "locale"
    UserContextKey   contextKey = "user"
)
