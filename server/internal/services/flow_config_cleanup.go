package services

import (
	"context"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// FlowConfigCleanupResult counts stored flows, deleted ones included.
type FlowConfigCleanupResult struct {
	Checked, Affected, Changed int
}

// storedFlow reads the column as it is stored, without the hooks of models.CloudAction.
type storedFlow struct {
	ID     uint
	Action string
}

func (storedFlow) TableName() string { return models.CloudAction{}.TableName() }

// CleanStoredFlowConfigs applies models.CleanFlowConfig to flows stored earlier. Without apply it only
// counts. Versions and times stay the same, so no panel sees the row as a newer edit. It can be
// stopped and run again. It covers cloud_actions only.
func CleanStoredFlowConfigs(ctx context.Context, db *gorm.DB, apply bool, batch int) (FlowConfigCleanupResult, error) {
	var result FlowConfigCleanupResult
	if batch <= 0 {
		batch = 200
	}
	// SQL logging would print the settings.
	db = db.WithContext(ctx).Session(&gorm.Session{Logger: logger.Discard})
	for lastID := uint(0); ; {
		var flows []storedFlow
		if err := db.Where("id > ?", lastID).Order("id").Limit(batch).Find(&flows).Error; err != nil {
			return result, err
		}
		for _, flow := range flows {
			lastID = flow.ID
			result.Checked++
			if _, found := models.CleanFlowConfig(flow.Action); !found {
				continue
			}
			result.Affected++
			if !apply {
				continue
			}
			changed, err := cleanStoredFlow(db, flow.ID)
			if err != nil {
				return result, err
			}
			if changed {
				result.Changed++
			}
		}
		if len(flows) < batch {
			return result, nil
		}
	}
}

// cleanStoredFlow reads the row again under a lock, so an edit made in the meantime is kept.
func cleanStoredFlow(db *gorm.DB, id uint) (changed bool, err error) {
	err = db.Transaction(func(tx *gorm.DB) error {
		var flows []storedFlow
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).Find(&flows).Error; err != nil || len(flows) == 0 {
			return err
		}
		cleaned, found := models.CleanFlowConfig(flows[0].Action)
		if !found {
			return nil
		}
		changed = true
		return tx.Model(&storedFlow{}).Where("id = ?", id).UpdateColumn("action", cleaned).Error
	})
	return changed && err == nil, err
}
