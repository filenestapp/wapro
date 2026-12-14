package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudCallLog stores call logs for sync/persistence.
type CloudCallLog struct {
	BaseModel
	TenantID          uint           `gorm:"index" json:"tenantId"`
	UserID            uint           `gorm:"index" json:"userId"`
	CallID            string         `gorm:"size:191;uniqueIndex:idx_call_tenant" json:"callId"`
	Remote            string         `gorm:"size:191" json:"remote"`
	From              string         `gorm:"column:from_user;size:191" json:"from"`
	To                string         `gorm:"column:to_user;size:191" json:"to"`
	SelfPhone         string         `gorm:"size:45;index" json:"selfPhone"`
	RemotePhone       string         `gorm:"size:45;index" json:"remotePhone"`
	CallerPhone       string         `gorm:"size:45;index" json:"callerPhone"`
	CalleePhone       string         `gorm:"size:45;index" json:"calleePhone"`
	RemoteExternalID  string         `gorm:"size:191;index" json:"remoteExternalId"`
	CallerExternalID  string         `gorm:"size:191;index" json:"callerExternalId"`
	CalleeExternalID  string         `gorm:"size:191;index" json:"calleeExternalId"`
	FromMe            bool           `json:"fromMe"`
	Type              string         `gorm:"size:32" json:"type"`
	Timestamp         time.Time      `json:"timestamp"`
	CallOutcome       string         `gorm:"size:64" json:"callOutcome"`
	IsVideoCall       bool           `json:"isVideoCall"`
	CallDuration      int            `json:"callDuration"` // seconds
	CallCreator       string         `gorm:"size:191" json:"callCreator"`
	CallParticipants  datatypes.JSON `gorm:"type:json" json:"callParticipants"`
	ViewMode          string         `gorm:"size:64" json:"viewMode"`
	MessageRangeIndex string         `gorm:"size:255" json:"messageRangeIndex"`
	RowID             int64          `json:"rowId"`
	IsMdHistoryMsg    bool           `json:"isMdHistoryMsg"`
	IsCallLink        bool           `json:"isCallLink"`
	Star              bool           `json:"star"`
	EphemeralDuration int            `json:"ephemeralDuration"`
	Version           uint           `json:"version"`
	DataUpdatedAt     time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Source            string         `gorm:"size:32" json:"source"`
	IsDeleted         bool           `gorm:"index" json:"isDeleted"`
}

func (CloudCallLog) TableName() string {
	return "cloud_call_logs"
}
