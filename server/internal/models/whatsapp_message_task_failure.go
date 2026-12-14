package models

import "time"

// WhatsAppMessageTaskFailure 记录某次 WhatsApp 消息发送任务的单次失败（时间与原因）。
// 同一任务多次失败会留存多条记录，便于追溯每一次失败的详情。
type WhatsAppMessageTaskFailure struct {
	ID       uint      `gorm:"primaryKey" json:"id"`
	TaskID   uint      `gorm:"not null;index:idx_whatsapp_message_task_failures_task" json:"taskId"`
	Attempt  int       `gorm:"not null" json:"attempt"`
	Error    string    `gorm:"type:text;not null" json:"error"`
	FailedAt time.Time `gorm:"not null;index:idx_whatsapp_message_task_failures_failed_at" json:"failedAt"`
}
