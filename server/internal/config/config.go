package config

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/mail"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

// Config groups runtime configuration for the SaaS backend.
type Config struct {
	App struct {
		Port                string
		ReadTimeout         time.Duration
		WriteTimeout        time.Duration
		TenantHeader        string
		LocaleHeader        string
		DefaultLocale       string
		AllowedOrigins      []string
		EnablePublicSwagger bool
		MaxBodyBytes        int64
		// TrustedProxies lists the proxy IPs/CIDRs whose X-Forwarded-For is believed.
		TrustedProxies []string
	}
	Database struct {
		DSN             string
		MaxIdleConns    int
		MaxOpenConns    int
		ConnMaxLifetime time.Duration
	}
	Security struct {
		JWTSecret             string
		JWTAccessTokenExpiry  time.Duration
		JWTRefreshTokenExpiry time.Duration
		JWTRefreshThreshold   time.Duration // Token will be auto-refreshed when remaining time is less than this
		AllowLegacyIdentify   bool
	}
	Billing struct {
		StripeSecretKey       string
		StripeWebhookSecret   string
		StripePublishableKey  string
		StripeAPIBaseURL      string
		StripeSuccessURL      string
		StripeCancelURL       string
		StripePortalReturnURL string
		// StripePortalConfigurationPro is the Stripe portal configuration (bpc_...) that offers only the
		// Pro prices. The default configuration of the account offers only the Business prices.
		StripePortalConfigurationPro string
		StripePriceProMonthly        string
		StripePriceProYearly         string
		StripePriceBusinessMonthly   string
		StripePriceBusinessYearly    string
		DefaultTrialDays             int
		EntitlementSigningKey        string
	}
	Integrations struct {
		// SecretKeys is "id:key,id:key" with keys of 32 bytes in base64. The first one encrypts, all
		// decrypt. Empty turns integration connections off.
		SecretKeys string
	}
	Auth struct {
		EmailCodeRequired bool
		// RequireVerifiedEmail refuses gated features to workspaces whose account email is not
		// verified (issue #64). Turn it on only after the clients can verify an existing account.
		RequireVerifiedEmail bool
		EmailCodeSecret      string
		RecoveryPortalOrigin string
		// emailCodeSecretSet records that AUTH_EMAIL_CODE_SECRET was given (not the JWT fallback).
		emailCodeSecretSet        bool
		GoogleClientIDs           []string
		GoogleDesktopClientID     string
		GoogleDesktopClientSecret string
	}
	Mail struct {
		ResendAPIKey     string
		ResendAPIBaseURL string
		From             string
		ReplyTo          string
		// LogOnly writes emails (including codes) to the log instead of sending them.
		// Development only; ignored in production.
		LogOnly bool
	}
	OpenAI struct {
		APIKey  string
		BaseURL string
		Model   string
	}
	S3 struct {
		AccessKeyID     string
		SecretAccessKey string
		Region          string
		Endpoint        string
		BucketName      string
		PublicURL       string
	}
	DesktopUpdates struct {
		Prefix            string
		UploadURLExpiry   time.Duration
		DownloadURLExpiry time.Duration
	}
	N8N struct {
		WebhookURL string
		Username   string
		Password   string
		Timeout    time.Duration
	}
	Redis struct {
		Address  string
		Password string
		DB       int
	}
	Logging struct {
		Level         string // DEBUG, INFO, WARN, ERROR, FATAL
		EnableFile    bool
		LogDir        string
		EnableDB      bool
		EnableCaller  bool
		Environment   string // development, production
		RetentionDays int
		EnableSQL     bool
		// SensitiveContent shows customer content in diagnostic prints to the process output. Never credentials.
		SensitiveContent bool
	}
	// Messaging 配置开放 API 发送消息的兜底发送账号。
	Messaging struct {
		// DefaultSenderPhones 来自 WHATSAPP_DEFAULT_SENDER_PHONES（英文逗号分隔）。
		DefaultSenderPhones []string
	}
}

// Load reads environment variables (with .env support) and produces a Config.
func Load() *Config {
	// Set by the Makefile for local starts only. Values already in the environment are kept, so this file
	// wins over .env. A broken file stops the start, otherwise the server would run on the values in .env.
	// The error text is left out because it quotes the file.
	if file := os.Getenv("LOCAL_ENV_FILE"); file != "" {
		if err := godotenv.Load(file); err != nil && !errors.Is(err, fs.ErrNotExist) {
			log.Fatalf("read %s: invalid or unreadable env file", file)
		}
	}
	_ = godotenv.Load()

	cfg := &Config{}

	cfg.App.Port = getEnv("APP_PORT", "8080")
	cfg.App.ReadTimeout = getDurationEnv("APP_READ_TIMEOUT", 15*time.Second)
	cfg.App.WriteTimeout = getDurationEnv("APP_WRITE_TIMEOUT", 15*time.Second)
	cfg.App.TenantHeader = getEnv("TENANT_HEADER", "X-Tenant-ID")
	cfg.App.LocaleHeader = getEnv("LOCALE_HEADER", "Accept-Language")
	cfg.App.DefaultLocale = getEnv("DEFAULT_LOCALE", "en")
	cfg.App.AllowedOrigins = splitAndTrim(getEnv("ALLOWED_ORIGINS", "*"))
	cfg.App.EnablePublicSwagger = getEnv("ENABLE_PUBLIC_SWAGGER", "false") == "true"
	cfg.App.MaxBodyBytes = int64(getIntEnv("APP_MAX_BODY_BYTES", 20*1024*1024))

	// Loopback matches the documented nginx-on-the-same-host setup. "none" trusts no proxy.
	cfg.App.TrustedProxies = splitAndTrim(getEnv("TRUSTED_PROXIES", "127.0.0.1,::1"))
	if len(cfg.App.TrustedProxies) == 1 && strings.EqualFold(cfg.App.TrustedProxies[0], "none") {
		cfg.App.TrustedProxies = nil
	}

	cfg.Database.DSN = getEnv("DATABASE_DSN", "root:password@tcp(localhost:3306)/wa_plus?charset=utf8mb4&parseTime=True&loc=Local")
	cfg.Database.MaxIdleConns = getIntEnv("DATABASE_MAX_IDLE", 10)
	cfg.Database.MaxOpenConns = getIntEnv("DATABASE_MAX_OPEN", 25)
	cfg.Database.ConnMaxLifetime = getDurationEnv("DATABASE_CONN_MAX_LIFETIME", time.Hour)

	cfg.Security.JWTSecret = getEnv("JWT_SECRET", "change-me")
	cfg.Security.JWTAccessTokenExpiry = getDurationEnv("JWT_ACCESS_TOKEN_EXPIRY", 7*24*time.Hour)    // Default: 7 days
	cfg.Security.JWTRefreshTokenExpiry = getDurationEnv("JWT_REFRESH_TOKEN_EXPIRY", 30*24*time.Hour) // Default: 30 days
	cfg.Security.JWTRefreshThreshold = getDurationEnv("JWT_REFRESH_THRESHOLD", 24*time.Hour)         // Default: refresh when < 1 day remaining
	cfg.Security.AllowLegacyIdentify = getEnv("ALLOW_LEGACY_IDENTIFY", "false") == "true"

	cfg.Billing.StripeSecretKey = getEnv("STRIPE_SECRET_KEY", "")
	cfg.Billing.StripeWebhookSecret = getEnv("STRIPE_WEBHOOK_SECRET", "")
	cfg.Billing.StripePublishableKey = getEnv("STRIPE_PUBLISHABLE_KEY", "")
	cfg.Billing.StripeAPIBaseURL = getEnv("STRIPE_API_BASE_URL", "https://api.stripe.com")
	cfg.Billing.StripeSuccessURL = getEnv("STRIPE_SUCCESS_URL", "https://admin-portal.wapro.ai/billing?checkout=success")
	cfg.Billing.StripeCancelURL = getEnv("STRIPE_CANCEL_URL", "https://admin-portal.wapro.ai/billing?checkout=canceled")
	cfg.Billing.StripePortalReturnURL = getEnv("STRIPE_PORTAL_RETURN_URL", "https://admin-portal.wapro.ai/billing")
	cfg.Billing.StripePortalConfigurationPro = getEnv("STRIPE_PORTAL_CONFIGURATION_PRO", "")
	cfg.Billing.StripePriceProMonthly = getEnv("STRIPE_PRICE_PRO_MONTHLY", "")
	cfg.Billing.StripePriceProYearly = getEnv("STRIPE_PRICE_PRO_YEARLY", "")
	cfg.Billing.StripePriceBusinessMonthly = getEnv("STRIPE_PRICE_BUSINESS_MONTHLY", "")
	cfg.Billing.StripePriceBusinessYearly = getEnv("STRIPE_PRICE_BUSINESS_YEARLY", "")
	cfg.Billing.DefaultTrialDays = getIntEnv("BILLING_DEFAULT_TRIAL_DAYS", 14)
	cfg.Billing.EntitlementSigningKey = getEnv("ENTITLEMENT_SIGNING_KEY", "")
	if cfg.Billing.EntitlementSigningKey == "" {
		cfg.Billing.EntitlementSigningKey = cfg.Security.JWTSecret
	}

	cfg.Integrations.SecretKeys = strings.TrimSpace(strings.Trim(strings.TrimSpace(getEnv("INTEGRATION_SECRET_KEYS", "")), `"'`))

	cfg.Auth.RecoveryPortalOrigin = strings.TrimSpace(getEnv("ADMIN_PORTAL_ORIGIN", ""))
	cfg.Auth.EmailCodeRequired = getEnv("AUTH_EMAIL_CODE_REQUIRED", "true") != "false"
	cfg.Auth.RequireVerifiedEmail = getEnv("AUTH_REQUIRE_VERIFIED_EMAIL", "false") == "true"
	cfg.Auth.EmailCodeSecret = strings.TrimSpace(strings.Trim(strings.TrimSpace(getEnv("AUTH_EMAIL_CODE_SECRET", "")), `"'`))
	cfg.Auth.emailCodeSecretSet = cfg.Auth.EmailCodeSecret != ""
	if !cfg.Auth.emailCodeSecretSet {
		cfg.Auth.EmailCodeSecret = cfg.Security.JWTSecret
	}
	// Accepted ID token audiences: the web client, any extra clients, and the desktop client.
	cfg.Auth.GoogleClientIDs = appendUnique(nil, getEnv("GOOGLE_OAUTH_CLIENT_ID", ""))
	for _, id := range splitAndTrim(getEnv("GOOGLE_OAUTH_CLIENT_IDS", "")) {
		cfg.Auth.GoogleClientIDs = appendUnique(cfg.Auth.GoogleClientIDs, id)
	}
	cfg.Auth.GoogleDesktopClientID = strings.TrimSpace(strings.Trim(strings.TrimSpace(getEnv("GOOGLE_OAUTH_DESKTOP_CLIENT_ID", "")), `"'`))
	cfg.Auth.GoogleDesktopClientSecret = strings.TrimSpace(strings.Trim(strings.TrimSpace(getEnv("GOOGLE_OAUTH_DESKTOP_CLIENT_SECRET", "")), `"'`))
	cfg.Auth.GoogleClientIDs = appendUnique(cfg.Auth.GoogleClientIDs, cfg.Auth.GoogleDesktopClientID)

	cfg.Mail.ResendAPIKey = strings.TrimSpace(strings.Trim(strings.TrimSpace(getEnv("RESEND_API_KEY", "")), `"'`))
	cfg.Mail.ResendAPIBaseURL = getEnv("RESEND_API_BASE_URL", "https://api.resend.com")
	cfg.Mail.From = getEnv("MAIL_FROM", "WAPro <no-reply@wapro.ai>")
	cfg.Mail.ReplyTo = getEnv("MAIL_REPLY_TO", "")
	cfg.Mail.LogOnly = getEnv("MAIL_LOG_ONLY", "false") == "true"

	cfg.OpenAI.APIKey, cfg.OpenAI.BaseURL = normalizeOpenAIConfig(
		getEnv("OPENAI_API_KEY", ""),
		getEnv("OPENAI_BASE_URL", ""),
	)
	cfg.OpenAI.Model = getEnv("OPENAI_MODEL", "gpt-4")

	cfg.S3.AccessKeyID = getEnv("S3_ACCESS_KEY_ID", "")
	cfg.S3.SecretAccessKey = getEnv("S3_SECRET_ACCESS_KEY", "")
	cfg.S3.Region = getEnv("S3_REGION", "us-east-1")
	cfg.S3.Endpoint = getEnv("S3_ENDPOINT", "")
	cfg.S3.BucketName = getEnv("S3_BUCKET_NAME", "wa-plus")
	cfg.S3.PublicURL = getEnv("S3_PUBLIC_URL", "")

	cfg.DesktopUpdates.Prefix = getEnv("DESKTOP_UPDATE_R2_PREFIX", "desktop-updates")
	cfg.DesktopUpdates.UploadURLExpiry = getDurationEnv("DESKTOP_UPDATE_UPLOAD_URL_EXPIRY", time.Hour)
	cfg.DesktopUpdates.DownloadURLExpiry = getDurationEnv("DESKTOP_UPDATE_DOWNLOAD_URL_EXPIRY", time.Hour)

	cfg.N8N.WebhookURL = getEnv("N8N_WEBHOOK_URL", "")
	cfg.N8N.Username = getEnv("N8N_WEBHOOK_USERNAME", "")
	cfg.N8N.Password = getEnv("N8N_WEBHOOK_PASSWORD", "")
	cfg.N8N.Timeout = getDurationEnv("N8N_WEBHOOK_TIMEOUT", 30*time.Second)

	cfg.Redis.Address = getEnv("REDIS_ADDRESS", "localhost:6379")
	cfg.Redis.Password = getEnv("REDIS_PASSWORD", "")
	cfg.Redis.DB = getIntEnv("REDIS_DB", 0)

	cfg.Logging.Level = getEnv("LOG_LEVEL", "INFO")
	cfg.Logging.EnableFile = getEnv("LOG_ENABLE_FILE", "true") == "true"
	cfg.Logging.LogDir = getEnv("LOG_DIR", "./logs")
	cfg.Logging.EnableDB = getEnv("LOG_ENABLE_DB", "false") == "true"
	cfg.Logging.EnableCaller = getEnv("LOG_ENABLE_CALLER", "true") == "true"
	cfg.Logging.Environment = strings.ToLower(strings.TrimSpace(strings.Trim(strings.TrimSpace(getEnv("ENVIRONMENT", "development")), `"'`)))
	cfg.Logging.RetentionDays = getIntEnv("LOG_RETENTION_DAYS", 30)
	cfg.Logging.EnableSQL = getEnv("LOG_ENABLE_SQL", "false") == "true"
	cfg.Logging.SensitiveContent = getEnv("LOG_SENSITIVE_CONTENT", "false") == "true"

	cfg.Messaging.DefaultSenderPhones = splitAndTrim(getEnv("WHATSAPP_DEFAULT_SENDER_PHONES", ""))

	return cfg
}

// NormalizeTrustedProxies returns the entries in the form Gin compares peers with: IPv4-mapped
// IPv6 becomes IPv4 and host bits are cleared. It rejects malformed entries and ranges wider than
// any private network, because trusting arbitrary clients would let anyone choose the IP that rate
// limits and audit records see.
func NormalizeTrustedProxies(proxies []string) ([]string, error) {
	const minBitsIPv4, minBitsIPv6 = 8, 7 // 10.0.0.0/8 and fc00::/7
	out := make([]string, 0, len(proxies))
	for i, entry := range proxies {
		if addr, err := netip.ParseAddr(entry); err == nil && addr.Zone() == "" {
			out = append(out, addr.Unmap().String())
			continue
		}
		prefix, err := netip.ParsePrefix(entry)
		if err != nil {
			return nil, fmt.Errorf("TRUSTED_PROXIES entry %d is not an IP address or CIDR range", i+1)
		}
		addr, bits := prefix.Addr(), prefix.Bits()
		if addr.Is4In6() {
			addr, bits = addr.Unmap(), bits-96
		}
		if (addr.Is4() && bits < minBitsIPv4) || bits < minBitsIPv6 {
			return nil, fmt.Errorf("TRUSTED_PROXIES entry %d trusts too many addresses", i+1)
		}
		out = append(out, netip.PrefixFrom(addr, bits).Masked().String())
	}
	return out, nil
}

// ValidateProduction verifies critical security settings when running in production mode.
func (c *Config) ValidateProduction() error {
	if c == nil || !strings.EqualFold(c.Logging.Environment, "production") {
		return nil
	}
	secret := strings.TrimSpace(c.Security.JWTSecret)
	if secret == "" || secret == "change-me" || len(secret) < 16 {
		return fmt.Errorf("JWT_SECRET must be set to a strong secret (>= 16 chars) in production")
	}
	if s := c.Auth.EmailCodeSecret; c.Auth.emailCodeSecretSet && (len(s) < 16 || s == "change-me") {
		return fmt.Errorf("AUTH_EMAIL_CODE_SECRET must be a strong secret (>= 16 chars) in production, or unset to use JWT_SECRET")
	}
	if c.Auth.EmailCodeRequired && strings.TrimSpace(c.Mail.ResendAPIKey) == "" {
		return fmt.Errorf("RESEND_API_KEY must be set in production unless AUTH_EMAIL_CODE_REQUIRED=false")
	}
	if c.Auth.RequireVerifiedEmail && strings.TrimSpace(c.Mail.ResendAPIKey) == "" {
		// Without mail, unverified workspaces would be locked out with no way to verify.
		return fmt.Errorf("RESEND_API_KEY must be set in production when AUTH_REQUIRE_VERIFIED_EMAIL=true")
	}
	if strings.TrimSpace(c.Mail.ResendAPIKey) != "" {
		if u, err := url.Parse(c.Mail.ResendAPIBaseURL); err != nil || u.Scheme != "https" || u.Hostname() == "" || !validURLPort(u.Port()) || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.Contains(c.Mail.ResendAPIBaseURL, "#") {
			return fmt.Errorf("RESEND_API_BASE_URL must be an https URL without user info, query or fragment in production")
		}
		if _, err := mail.ParseAddress(c.Mail.From); err != nil {
			return fmt.Errorf("MAIL_FROM must be a valid address in production: %v", err)
		}
		if c.Mail.ReplyTo != "" {
			if _, err := mail.ParseAddress(c.Mail.ReplyTo); err != nil {
				return fmt.Errorf("MAIL_REPLY_TO must be a valid address in production: %v", err)
			}
		}
	}
	return nil
}

func appendUnique(list []string, value string) []string {
	value = strings.TrimSpace(value)
	if value == "" {
		return list
	}
	for _, existing := range list {
		if existing == value {
			return list
		}
	}
	return append(list, value)
}

func splitAndTrim(value string) []string {
	if value == "" {
		return nil
	}
	raw := strings.Split(value, ",")
	cleaned := make([]string, 0, len(raw))
	for _, item := range raw {
		trimmed := strings.TrimSpace(item)
		if trimmed != "" {
			cleaned = append(cleaned, trimmed)
		}
	}
	return cleaned
}

func normalizeOpenAIConfig(apiKey, baseURL string) (string, string) {
	apiKey = strings.TrimSpace(apiKey)
	baseURL = strings.TrimSpace(baseURL)

	if looksLikeURL(apiKey) && baseURL != "" && !looksLikeURL(baseURL) {
		log.Println("config: OPENAI_API_KEY appears to contain a URL and OPENAI_BASE_URL appears to contain a key; swapping values")
		return baseURL, apiKey
	}

	return apiKey, baseURL
}

func looksLikeURL(value string) bool {
	return strings.HasPrefix(value, "http://") || strings.HasPrefix(value, "https://")
}

func getEnv(key, fallback string) string {
	if val, ok := os.LookupEnv(key); ok {
		return strings.Trim(strings.TrimSpace(val), "`\"'")
	}
	return fallback
}

func getIntEnv(key string, fallback int) int {
	val := getEnv(key, "")
	if val == "" {
		return fallback
	}
	i, err := strconv.Atoi(val)
	if err != nil {
		log.Printf("config: invalid int for %s: %v", key, err)
		return fallback
	}
	return i
}

func getDurationEnv(key string, fallback time.Duration) time.Duration {
	val := getEnv(key, "")
	if val == "" {
		return fallback
	}
	d, err := time.ParseDuration(val)
	if err != nil {
		log.Printf("config: invalid duration for %s: %v", key, err)
		return fallback
	}
	return d
}

// validURLPort accepts an absent port or one in 1-65535.
func validURLPort(port string) bool {
	if port == "" {
		return true
	}
	n, err := strconv.Atoi(port)
	return err == nil && n >= 1 && n <= 65535
}
