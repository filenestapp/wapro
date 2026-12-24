package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type failingFiles struct {
	repositories.FileUploadRepository
	added, moved int
}

func (f *failingFiles) AddMissingEntries(context.Context) error { f.added++; return errors.New("bad") }
func (f *failingFiles) MoveEntriesOfFormerUsers(context.Context) error {
	f.moved++
	return nil
}

func TestEntriesAreTidiedOnceADayAlsoAfterAFailure(t *testing.T) {
	files := &failingFiles{}
	service := &fileUploadService{repo: files}
	last := service.tidyEntries(context.Background(), time.Time{})
	last = service.tidyEntries(context.Background(), last)
	if files.added != 1 || files.moved != 1 {
		t.Errorf("ran %d and %d times", files.added, files.moved)
	}
	service.tidyEntries(context.Background(), last.Add(-entriesInterval))
	if files.added != 2 || files.moved != 2 {
		t.Errorf("ran %d and %d times", files.added, files.moved)
	}
}
