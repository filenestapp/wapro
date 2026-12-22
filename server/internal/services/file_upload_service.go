package services

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type FileUploadService interface {
	UploadFileWithChecksum(ctx context.Context, user *models.User, file *multipart.FileHeader, checksum, folder string) (*models.FileUpload, error)
	GetFileByChecksum(ctx context.Context, userID uint, checksum string) (*models.FileUpload, error)
	HasUserFile(ctx context.Context, userID uint, fileKey string) (bool, error)
	ListUserFiles(ctx context.Context, userID uint, page, limit int) ([]models.FileUpload, int64, error)
	DeleteFile(ctx context.Context, userID uint, fileKey string) error
}

type fileUploadService struct {
	repo      repositories.FileUploadRepository
	s3Service *S3StorageService
}

func NewFileUploadService(repo repositories.FileUploadRepository, s3Service *S3StorageService) FileUploadService {
	return &fileUploadService{
		repo:      repo,
		s3Service: s3Service,
	}
}

func (s *fileUploadService) UploadFileWithChecksum(ctx context.Context, user *models.User, file *multipart.FileHeader, checksum, folder string) (*models.FileUpload, error) {
	// Set default folder if not provided
	if folder == "" {
		folder = "uploads"
	}

	// Check if file with same checksum already exists for this user
	existingFile, err := s.repo.FindByChecksum(ctx, user.ID, checksum)
	if err == nil && existingFile != nil {
		// File with same checksum exists, increment upload count and update timestamp
		err := s.repo.UpdateUploadCount(ctx, user.ID, existingFile.FileKey, time.Now())
		if err != nil {
			return nil, fmt.Errorf("failed to update upload count: %w", err)
		}

		// Refresh the record to get updated values
		updatedFile, err := s.repo.FindByChecksum(ctx, user.ID, checksum)
		if err != nil {
			return nil, fmt.Errorf("failed to fetch updated file record: %w", err)
		}

		return updatedFile, nil
	}

	// No file with same checksum exists, upload new file
	uploadResult, err := s.s3Service.UploadFile(ctx, file, folder)
	if err != nil {
		return nil, fmt.Errorf("failed to upload file to storage: %w", err)
	}

	// Create database record
	fileUpload := &models.FileUpload{
		TenantID:     user.TenantID,
		UserID:       user.ID,
		FileKey:      uploadResult.FileKey,
		FileName:     uploadResult.FileName,
		FileURL:      uploadResult.FileURL,
		FileSize:     uploadResult.FileSize,
		Checksum:     checksum,
		ContentType:  file.Header.Get("Content-Type"),
		Folder:       folder,
		UploadCount:  1,
		LastUploadAt: time.Now(),
	}

	err = s.repo.Create(ctx, fileUpload)
	if err != nil {
		return nil, fmt.Errorf("failed to create file upload record: %w", err)
	}

	return fileUpload, nil
}

func (s *fileUploadService) GetFileByChecksum(ctx context.Context, userID uint, checksum string) (*models.FileUpload, error) {
	return s.repo.FindByChecksum(ctx, userID, checksum)
}

func (s *fileUploadService) HasUserFile(ctx context.Context, userID uint, fileKey string) (bool, error) {
	fileInfo, err := s.repo.FindByFileKey(ctx, userID, fileKey)
	if err != nil {
		return false, err
	}
	return fileInfo != nil, nil
}

func (s *fileUploadService) ListUserFiles(ctx context.Context, userID uint, page, limit int) ([]models.FileUpload, int64, error) {
	if page < 1 {
		page = 1
	}
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}

	offset := (page - 1) * limit
	return s.repo.ListByUser(ctx, userID, limit, offset)
}

func (s *fileUploadService) DeleteFile(ctx context.Context, userID uint, fileKey string) error {
	// Get file info first to retrieve S3 file key
	fileInfo, err := s.repo.FindByFileKey(ctx, userID, fileKey)
	if err != nil {
		return err
	}

	// Delete from S3
	err = s.s3Service.DeleteFile(ctx, fileInfo.FileKey)
	if err != nil {
		// Log the error but don't fail the operation if S3 deletion fails
		fmt.Printf("Warning: Failed to delete file from S3: %s\n", s3ErrorText(err))
	}

	// Delete from database
	return s.repo.Delete(ctx, userID, fileKey)
}

// CalculateChecksum calculates SHA-256 checksum of a file
func CalculateChecksum(file *multipart.FileHeader) (string, error) {
	src, err := file.Open()
	if err != nil {
		return "", fmt.Errorf("failed to open file for checksum calculation: %w", err)
	}
	defer src.Close()

	hasher := sha256.New()
	if _, err := io.Copy(hasher, src); err != nil {
		return "", fmt.Errorf("failed to calculate file checksum: %w", err)
	}

	return hex.EncodeToString(hasher.Sum(nil)), nil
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
