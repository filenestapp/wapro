package models

import "time"

// IntegrationConnection is one external system of a workspace. Only the integrations service reads
// Secret, and no response carries it.
type IntegrationConnection struct {
	ID           string `gorm:"primaryKey;size:40"`
	CreatedAt    time.Time
	UpdatedAt    time.Time
	TenantID     uint
	UserID       *uint // nil for a team connection
	Name         string
	BaseURL      string
	AuthType     string
	AuthIn       string
	AuthName     string
	AuthUsername string  // also the client ID of oauth2
	AuthSettings *string // JSON, only of oauth2
	Secret       *string `json:"-"`
	Version      uint
}

func (IntegrationConnection) TableName() string { return "integration_connections" }

// Team reports whether the whole workspace shares the connection.
func (c *IntegrationConnection) Team() bool { return c.UserID == nil }

// IntegrationAction is one request to a connection. Request and Output are JSON.
type IntegrationAction struct {
	ID             string `gorm:"primaryKey;size:40"`
	CreatedAt      time.Time
	UpdatedAt      time.Time
	TenantID       uint
	ConnectionID   string
	Name           string
	Kind           string
	Request        string
	Output         string
	TimeoutSeconds int
	Version        uint
	Connection     *IntegrationConnection `gorm:"foreignKey:ConnectionID"`
}

func (IntegrationAction) TableName() string { return "integration_actions" }

// IntegrationRun records that an action ran, without what was sent or received.
type IntegrationRun struct {
	ID             string    `gorm:"primaryKey;size:40" json:"runId"`
	ActionID       *string   `json:"actionId"`
	UserID         uint      `json:"userId"`
	StartedAt      time.Time `json:"startedAt"`
	DurationMs     int64     `json:"durationMs"`
	Result         string    `json:"result"`
	UpstreamStatus *int      `json:"upstreamStatus"`
	Test           bool      `json:"test"`
	TenantID       uint      `json:"-"`
	Team           bool      `json:"-"`
}

func (IntegrationRun) TableName() string { return "integration_runs" }
