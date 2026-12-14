package models

import "time"

const (
	WhatsAppMessageTaskStatusPending    = "pending"
	WhatsAppMessageTaskStatusProcessing = "processing"
	WhatsAppMessageTaskStatusSent       = "sent"
	WhatsAppMessageTaskStatusFailed     = "failed"

	// WhatsAppMessageTaskBusinessTypeRetryUntilOnline 表示需要等待发送账号上线、持续重试直到成功的任务。
	// 该类型任务优先使用指定账号发送，失败后按备用账号
	// 逐个重试；离线时按特殊策略重试直到成功。
	WhatsAppMessageTaskBusinessTypeRetryUntilOnline = "retry_until_online"
)

type WhatsAppMessageTask struct {
	BaseModel
	UserID string `gorm:"size:64;index:idx_whatsapp_message_tasks_due,priority:3" json:"userId"`
	// AlternateUserID 是备用发送账号 id 列表（英文逗号分隔）。创建任务时根据
	// WHATSAPP_DEFAULT_SENDER_PHONES 配置的手机号查询对应 user_id 后存入。
	AlternateUserID string    `gorm:"column:alternate_user_id;size:512" json:"alternateUserId"`
	ChatID          string    `gorm:"size:191;not null" json:"chatId"`
	Message         string    `gorm:"type:text;not null" json:"message"`
	MessageType     string    `gorm:"size:32;not null;default:text" json:"messageType"`
	QuotedMessageID string    `gorm:"column:quoted_message_id;size:191;not null;default:''" json:"quotedMessageId"`
	BusinessType    string    `gorm:"size:64;index:idx_whatsapp_message_tasks_business,priority:1" json:"businessType"`
	BusinessID      uint      `gorm:"index:idx_whatsapp_message_tasks_business,priority:2" json:"businessId"`
	Status          string    `gorm:"size:32;not null;index:idx_whatsapp_message_tasks_due,priority:1" json:"status"`
	Attempts        int       `gorm:"not null;default:0" json:"attempts"`
	MaxAttempts     int       `gorm:"not null;default:5" json:"maxAttempts"`
	NextRetryAt     time.Time `gorm:"not null;index:idx_whatsapp_message_tasks_due,priority:2" json:"nextRetryAt"`
	LastError       string    `gorm:"type:text" json:"lastError"`
	WaitingOnline   bool      `gorm:"column:waiting_online;not null;default:false;index:idx_whatsapp_message_tasks_waiting" json:"waitingOnline"`
	RequestID       string    `gorm:"size:191" json:"requestId"`
	// SentUserID 记录发送成功时所用备用账号的 user_id；由主账号（user_id）发送成功时为空。
	SentUserID string     `gorm:"column:sent_user_id;size:64" json:"sentUserId"`
	SentAt     *time.Time `json:"sentAt,omitempty"`
}
