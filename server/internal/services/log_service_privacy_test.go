package services

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type savedLogs struct {
	repositories.LogRepository
	rows chan *models.Log
}

func (s savedLogs) Create(_ context.Context, row *models.Log) error {
	s.rows <- row
	return nil
}

// The stored row, not only the callback entry, must be free of content.
func TestStoredLogRowHasNoContent(t *testing.T) {
	repo := savedLogs{rows: make(chan *models.Log, 1)}
	service := NewLogService(repo)
	log := logger.New(logger.Config{Level: "INFO", EnableDB: true, Environment: "production"})
	log.SetDBCallback(func(e logger.LogEntry) { _ = service.SaveLogEntry(e) })
	log.Info("sending task", map[string]interface{}{
		"taskId": 12, "message": "private words", "params": map[string]interface{}{"text": "private words"},
	})
	raw, err := json.Marshal(<-repo.rows)
	if err != nil {
		t.Fatal(err)
	}
	if out := string(raw); strings.Contains(out, "private") || !strings.Contains(out, "sending task") || !strings.Contains(out, "taskId") {
		t.Fatal(out)
	}
}
