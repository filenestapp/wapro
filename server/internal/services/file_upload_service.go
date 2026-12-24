package services

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"path/filepath"
	"time"

	"github.com/google/uuid"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

const (
	deletionInterval = 5 * time.Minute
	entriesInterval  = 24 * time.Hour // looks at all files
	deletionTimeout  = 30 * time.Second
)

// FileStorage holds the objects of the files.
type FileStorage interface {
	UploadFileStream(ctx context.Context, reader io.Reader, fileKey string, contentType string) error
	DeleteFile(ctx context.Context, fileKey string) error
	GetFileURL(fileKey string) string
}

type FileUploadService interface {
	// UploadFile stores a file in the folder, or returns the file of the workspace that has the same content. It fails
	// with a *repositories.StorageLimitError when the plan has no room for it.
	UploadFile(ctx context.Context, user *models.User, file *multipart.FileHeader, folder string) (*models.FileUpload, error)
	// StorageUsed is how many bytes the files of a workspace take.
	StorageUsed(ctx context.Context, tenantID uint) (int64, error)
	// DeleteReleasedFiles calls DeleteReleasedFilesOnce now and then every few minutes until ctx ends. Once a day it
	// also adds missing entries to the media libraries and moves those of users who have left.
	DeleteReleasedFiles(ctx context.Context)
	// DeleteReleasedFilesOnce deletes the files that are not in a media library any more, once their time is over. It
	// may run in several processes. What fails is tried again by a later call.
	DeleteReleasedFilesOnce(ctx context.Context) error
}

type fileUploadService struct {
	repo  repositories.FileUploadRepository
	files FileStorage
	limit StorageLimit
}

// StorageLimit returns how many bytes the files of a workspace may take.
type StorageLimit func(ctx context.Context, tenantID uint) (int64, error)

func NewStorageLimit(billing BillingService) StorageLimit {
	return func(ctx context.Context, tenantID uint) (int64, error) {
		plan, err := billing.GetSubscriptionSnapshot(ctx, tenantID)
		if err != nil {
			return 0, fmt.Errorf("failed to read the storage limit: %w", err)
		}
		return int64(plan.StorageLimitMB) * 1024 * 1024, nil
	}
}

func NewFileUploadService(repo repositories.FileUploadRepository, files FileStorage, billing BillingService) FileUploadService {
	return &fileUploadService{repo: repo, files: files, limit: NewStorageLimit(billing)}
}

func (s *fileUploadService) UploadFile(ctx context.Context, user *models.User, file *multipart.FileHeader, folder string) (*models.FileUpload, error) {
	limitBytes, err := s.limit(ctx, user.TenantID)
	if err != nil {
		return nil, err
	}
	src, err := file.Open()
	if err != nil {
		return nil, fmt.Errorf("failed to open file: %w", err)
	}
	defer src.Close()
	// The checksum decides which files are the same, so it is worked out here.
	hasher := sha256.New()
	if _, err := io.Copy(hasher, src); err != nil {
		return nil, fmt.Errorf("failed to calculate file checksum: %w", err)
	}
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		return nil, fmt.Errorf("failed to read file: %w", err)
	}

	name := filepath.Base(file.Filename)
	if name == "." || name == "/" {
		name = "upload"
	}
	fileKey := fmt.Sprintf("%s/%s-%s", folder, uuid.NewString()[:8], name)
	contentType := file.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	upload, err := s.repo.Reserve(ctx, models.FileUpload{
		TenantID:    user.TenantID,
		UserID:      user.ID,
		FileKey:     fileKey,
		FileName:    name,
		FileURL:     s.files.GetFileURL(fileKey),
		FileSize:    file.Size,
		Checksum:    hex.EncodeToString(hasher.Sum(nil)),
		ContentType: contentType,
		Folder:      folder,
	}, limitBytes)
	if err != nil {
		return nil, fmt.Errorf("failed to reserve storage: %w", err)
	}
	if upload.StoredAt != nil {
		return upload, nil
	}

	if err := s.files.UploadFileStream(ctx, src, upload.FileKey, upload.ContentType); err != nil {
		log.Printf("Failed to store a file: %s", s3ErrorText(err))
		return nil, fmt.Errorf("failed to upload file to storage: %w", err)
	}
	if err := s.repo.MarkStored(ctx, upload, user.ID, limitBytes); err != nil {
		return nil, fmt.Errorf("failed to update file upload record: %w", err)
	}
	return upload, nil
}

func (s *fileUploadService) StorageUsed(ctx context.Context, tenantID uint) (int64, error) {
	return s.repo.StorageUsed(ctx, tenantID)
}

func (s *fileUploadService) DeleteReleasedFiles(ctx context.Context) {
	ticker := time.NewTicker(deletionInterval)
	defer ticker.Stop()
	var entriesAdded time.Time
	for {
		entriesAdded = s.tidyEntries(ctx, entriesAdded)
		if err := s.DeleteReleasedFilesOnce(ctx); err != nil && ctx.Err() == nil {
			log.Printf("Warning: Deleted media files could not be removed: %s", s3ErrorText(err))
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// tidyEntries runs once a day, also when something failed: that can fail each time. It returns when it ran last.
func (s *fileUploadService) tidyEntries(ctx context.Context, last time.Time) time.Time {
	if time.Since(last) < entriesInterval {
		return last
	}
	if err := errors.Join(s.repo.AddMissingEntries(ctx), s.repo.MoveEntriesOfFormerUsers(ctx)); err != nil && ctx.Err() == nil {
		log.Printf("Warning: Media library entries could not be added or moved: %s", logger.SafeErrorText(err))
	}
	return time.Now()
}

func (s *fileUploadService) DeleteReleasedFilesOnce(ctx context.Context) error {
	var failed error
	for {
		files, err := s.repo.ClaimReleased(ctx)
		if err != nil {
			return err
		}
		deleted := 0
		for _, file := range files {
			if err := s.deleteFile(ctx, file); err != nil {
				failed = err
			} else {
				deleted++
			}
			if ctx.Err() != nil {
				return ctx.Err()
			}
		}
		if deleted == 0 { // Nothing left, or the storage does not work now. What was claimed is tried again later.
			return failed
		}
	}
}

func (s *fileUploadService) deleteFile(ctx context.Context, file models.FileUpload) error {
	ctx, cancel := context.WithTimeout(ctx, deletionTimeout)
	defer cancel()
	// Deleting an object twice is no error, so another process may do the same.
	if err := s.files.DeleteFile(ctx, file.FileKey); err != nil {
		return err
	}
	return s.repo.DeleteClaimed(ctx, file)
}

// s3ErrorText describes an S3 error by its HTTP status and, when it is a known one, its code.
func s3ErrorText(err error) string {
	text := logger.SafeErrorText(err)
	var coded interface{ ErrorCode() string }
	if errors.As(err, &coded) {
		switch code := coded.ErrorCode(); code {
		case "AccessDenied", "NoSuchKey", "NoSuchBucket", "InvalidAccessKeyId", "SignatureDoesNotMatch",
			"RequestTimeout", "RequestTimeTooSkewed", "SlowDown", "ServiceUnavailable", "InternalError":
			text = code
		}
	}
	var status interface{ HTTPStatusCode() int }
	if errors.As(err, &status) {
		text = fmt.Sprintf("HTTP %d, %s", status.HTTPStatusCode(), text)
	}
	return text
}
