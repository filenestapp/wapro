package repositories

import (
	"time"

	"gorm.io/gorm"
)

// deleteSyncedRecord marks one record as deleted in the same way as a deletion by its user: devices
// compare the version and the time with their own edits, and then remove their copy.
func deleteSyncedRecord(model *gorm.DB, id any) error {
	return model.Where("id = ? AND is_deleted = ?", id, false).Updates(map[string]any{
		"is_deleted":      true,
		"data_updated_at": time.Now().UTC().Truncate(time.Millisecond),
		"version":         gorm.Expr("version + 1"),
	}).Error
}
