package config

import (
	"log"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

// Config groups runtime configuration for the SaaS backend.
type Config struct {
	App struct {
		Port           string
		ReadTimeout    time.Duration
		WriteTimeout   time.Duration
		TenantHeader   string
		LocaleHeader   string
		DefaultLocale  string
		AllowedOrigins []string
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
	}
	// Messaging 配置开放 API 发送消息的兜底发送账号。
	Messaging struct {
		// DefaultSenderPhones 来自 WHATSAPP_DEFAULT_SENDER_PHONES（英文逗号分隔）。
		DefaultSenderPhones []string
	}
}

// Load reads environment variables (with .env support) and produces a Config.
func Load() *Config {
	_ = godotenv.Load()

	cfg := &Config{}

	cfg.App.Port = getEnv("APP_PORT", "8080")
	cfg.App.ReadTimeout = getDurationEnv("APP_READ_TIMEOUT", 15*time.Second)
	cfg.App.WriteTimeout = getDurationEnv("APP_WRITE_TIMEOUT", 15*time.Second)
	cfg.App.TenantHeader = getEnv("TENANT_HEADER", "X-Tenant-ID")
	cfg.App.LocaleHeader = getEnv("LOCALE_HEADER", "Accept-Language")
	cfg.App.DefaultLocale = getEnv("DEFAULT_LOCALE", "en")
	cfg.App.AllowedOrigins = splitAndTrim(getEnv("ALLOWED_ORIGINS", "*"))

	cfg.Database.DSN = getEnv("DATABASE_DSN", "root:password@tcp(localhost:3306)/wa_plus?charset=utf8mb4&parseTime=True&loc=Local")
	cfg.Database.MaxIdleConns = getIntEnv("DATABASE_MAX_IDLE", 10)
	cfg.Database.MaxOpenConns = getIntEnv("DATABASE_MAX_OPEN", 25)
	cfg.Database.ConnMaxLifetime = getDurationEnv("DATABASE_CONN_MAX_LIFETIME", time.Hour)

	cfg.Security.JWTSecret = getEnv("JWT_SECRET", "change-me")
	cfg.Security.JWTAccessTokenExpiry = getDurationEnv("JWT_ACCESS_TOKEN_EXPIRY", 7*24*time.Hour)    // Default: 7 days
	cfg.Security.JWTRefreshTokenExpiry = getDurationEnv("JWT_REFRESH_TOKEN_EXPIRY", 30*24*time.Hour) // Default: 30 days
	cfg.Security.JWTRefreshThreshold = getDurationEnv("JWT_REFRESH_THRESHOLD", 24*time.Hour)         // Default: refresh when < 1 day remaining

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
	cfg.Logging.EnableDB = getEnv("LOG_ENABLE_DB", "true") == "false"
	cfg.Logging.EnableCaller = getEnv("LOG_ENABLE_CALLER", "true") == "true"
	cfg.Logging.Environment = getEnv("ENVIRONMENT", "development")
	cfg.Logging.RetentionDays = getIntEnv("LOG_RETENTION_DAYS", 30)
	cfg.Logging.EnableSQL = getEnv("LOG_ENABLE_SQL", "true") == "false"

	cfg.Messaging.DefaultSenderPhones = splitAndTrim(getEnv("WHATSAPP_DEFAULT_SENDER_PHONES", ""))

	return cfg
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
