package repositories

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/datatypes"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// uploadReservation is how long an upload that has not finished holds its storage. It is longer than an upload may take.
const uploadReservation = 10 * time.Minute

// releasedWait is how long a released file is kept after its release and after its last upload, because someone may
// have got its address just before, and the entry in the media library may still follow.
const releasedWait = time.Hour

// deletionLease is how long a claimed file is left to the process that claimed it. Then its deletion is tried again.
const deletionLease = 10 * time.Minute

// entryWait is how long an app has time to save the entry of an uploaded file in the media library. Then the server does.
const entryWait = 7 * 24 * time.Hour

// maxClaimedFiles limits what one claim returns.
const maxClaimedFiles = 100

// releasedFile finds files that do not count any more. One whose deletion has begun never comes back.
const releasedFile = `(file_uploads.deleting_at IS NOT NULL OR (file_uploads.released_at IS NOT NULL AND ` + noEntry + `))`

const noEntry = `NOT EXISTS (SELECT 1 FROM cloud_media
	WHERE cloud_media.tenant_id = file_uploads.tenant_id AND cloud_media.url = file_uploads.file_url AND cloud_media.is_deleted = false)`

// StorageLimitError refuses a file that does not fit into the storage of the workspace.
type StorageLimitError struct {
	UsedBytes, LimitBytes int64
}

func (e *StorageLimitError) Error() string {
	return fmt.Sprintf("storage limit reached: %d of %d bytes used", e.UsedBytes, e.LimitBytes)
}

type FileUploadRepository interface {
	// Reserve takes the storage for a file. If the workspace has the same content already, it returns that file, which
	// needs no upload when StoredAt is set. Otherwise the caller stores the object under the returned FileKey.
	Reserve(ctx context.Context, file models.FileUpload, limitBytes int64) (*models.FileUpload, error)
	MarkStored(ctx context.Context, file *models.FileUpload) error
	// StorageUsed is what the files of a workspace take, with the uploads that are running.
	StorageUsed(ctx context.Context, tenantID uint) (int64, error)
	// AddMissingEntries lists files in the media library of their user whose app never did, or in the one of the
	// workspace owner if the user is not in the workspace any more. Only there the user can
	// delete them, and they may be in use, for example in a message or as an icon.
	AddMissingEntries(ctx context.Context) error
	// ClaimReleased returns files of one workspace whose objects the caller must delete, and none if there are no more
	// in any workspace. Until DeleteClaimed confirms it, a claimed file is returned again later.
	ClaimReleased(ctx context.Context) ([]models.FileUpload, error)
	// DeleteClaimed forgets a claimed file after its object was deleted.
	DeleteClaimed(ctx context.Context, file models.FileUpload) error
}

type fileUploadRepository struct {
	db *gorm.DB
}

func NewFileUploadRepository(db *gorm.DB) FileUploadRepository {
	return &fileUploadRepository{db: db}
}

// lockTenantFiles makes the changes to the files of a workspace wait for each other.
func lockTenantFiles(tx *gorm.DB, tenantID uint) error {
	var tenant models.Tenant
	return tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").Where("id = ?", tenantID).Take(&tenant).Error
}

func storageUsed(db *gorm.DB, tenantID uint, now time.Time) (int64, error) {
	var used int64
	err := db.Model(&models.FileUpload{}).
		Where("tenant_id = ? AND (stored_at IS NOT NULL OR last_upload_at > ?)", tenantID, now.Add(-uploadReservation)).
		Not(releasedFile).
		Select("COALESCE(SUM(file_size), 0)").Scan(&used).Error
	return used, err
}

func (r *fileUploadRepository) Reserve(ctx context.Context, file models.FileUpload, limitBytes int64) (*models.FileUpload, error) {
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockTenantFiles(tx, file.TenantID); err != nil {
			return err
		}
		now := time.Now()
		var existing models.FileUpload
		err := tx.Where("tenant_id = ? AND checksum = ?", file.TenantID, file.Checksum).Take(&existing).Error
		found := err == nil
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		used, err := storageUsed(tx, file.TenantID, now)
		if err != nil {
			return err
		}
		if found && existing.StoredAt != nil {
			var released int64
			if err := tx.Model(&models.FileUpload{}).Where("id = ?", existing.ID).Where(releasedFile).Count(&released).Error; err != nil {
				return err
			}
			if released > 0 && used+existing.FileSize > limitBytes {
				return &StorageLimitError{UsedBytes: used, LimitBytes: limitBytes}
			}
			if released > 0 {
				existing.UserID = file.UserID // The others have deleted it.
			}
			existing.UploadCount++
			existing.LastUploadAt = now
			existing.ReleasedAt = nil
			file = existing
			return tx.Model(&existing).Select("user_id", "upload_count", "last_upload_at", "released_at").Updates(&existing).Error
		}

		needed := file.FileSize
		if found && existing.LastUploadAt.After(now.Add(-uploadReservation)) {
			needed = 0 // The same file is being uploaded, and its storage is in the sum.
		}
		if used+needed > limitBytes {
			return &StorageLimitError{UsedBytes: used, LimitBytes: limitBytes}
		}
		if found {
			// Another upload of it runs or has failed. Both store the same content under the same key.
			existing.LastUploadAt = now
			file = existing
			return tx.Model(&existing).Select("last_upload_at").Updates(&existing).Error
		}
		file.UploadCount = 1
		file.LastUploadAt = now
		return tx.Create(&file).Error
	})
	if err != nil {
		return nil, err
	}
	return &file, nil
}

func (r *fileUploadRepository) MarkStored(ctx context.Context, file *models.FileUpload) error {
	now := time.Now()
	result := r.db.WithContext(ctx).Model(&models.FileUpload{}).Where("id = ?", file.ID).Update("stored_at", now)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		// Another upload stored it at the same second, or the file was deleted meanwhile.
		return r.db.WithContext(ctx).Where("id = ? AND stored_at IS NOT NULL", file.ID).Take(file).Error
	}
	file.StoredAt = &now
	return nil
}

func (r *fileUploadRepository) StorageUsed(ctx context.Context, tenantID uint) (int64, error) {
	return storageUsed(r.db.WithContext(ctx), tenantID, time.Now())
}

func (r *fileUploadRepository) AddMissingEntries(ctx context.Context) error {
	db := r.db.WithContext(ctx)
	missing := func(db *gorm.DB) *gorm.DB {
		return db.Where("stored_at IS NOT NULL AND released_at IS NULL AND last_upload_at < ?", time.Now().Add(-entryWait)).Where(noEntry)
	}
	var files []models.FileUpload
	if err := missing(db).Select("id", "tenant_id").Find(&files).Error; err != nil {
		return err
	}
	for _, found := range files {
		err := db.Transaction(func(tx *gorm.DB) error {
			// Another process may do the same.
			if err := lockTenantFiles(tx, found.TenantID); err != nil {
				return err
			}
			var file models.FileUpload
			if err := missing(tx).Where("id = ?", found.ID).Take(&file).Error; err != nil {
				return err
			}
			var user models.User
			err := tx.Select("id").Where("tenant_id = ?", file.TenantID).Where(tx.Where("id = ?", file.UserID).Or(AccountOwnerCondition)).
				Order(clause.Expr{SQL: "id = ? DESC, id", Vars: []any{file.UserID}}).Take(&user).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				user.ID = file.UserID // Without an owner an administrator still finds the file in the portal.
			} else if err != nil {
				return err
			}
			return tx.Create(&models.CloudMedia{
				TenantID: file.TenantID, UserID: user.ID, MediaID: "media_" + uuid.NewString(),
				Name: file.FileName, OriginalName: file.FileName, Type: mediaType(file.ContentType), Size: file.FileSize,
				Url: file.FileURL, MimeType: file.ContentType, Tags: datatypes.JSON("[]"), Checksum: file.Checksum,
				Version: 1, DataUpdatedAt: time.Now(), Source: "server",
			}).Error
		})
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
	}
	return nil
}

// mediaType is the type of a file in the media library, as in getMediaType of the extension.
func mediaType(contentType string) string {
	kind, _, _ := strings.Cut(contentType, "/")
	switch kind {
	case "image", "video", "audio":
		return kind
	}
	switch contentType {
	case "application/pdf", "text/plain", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
		return "document"
	}
	return "other"
}

func (r *fileUploadRepository) ClaimReleased(ctx context.Context) ([]models.FileUpload, error) {
	db := r.db.WithContext(ctx)
	due := func(db *gorm.DB) *gorm.DB {
		now := time.Now()
		// NULL sorts first, so files that cannot be deleted do not hold up the others.
		return db.Where("released_at < ? AND last_upload_at < ?", now.Add(-releasedWait), now.Add(-releasedWait)).
			Where("(deleting_at IS NULL OR deleting_at < ?)", now.Add(-deletionLease)).Where(releasedFile).Order("deleting_at, id")
	}
	var next []models.FileUpload
	if err := due(db).Limit(1).Find(&next).Error; err != nil || len(next) == 0 {
		return nil, err
	}
	var files []models.FileUpload
	err := db.Transaction(func(tx *gorm.DB) error {
		// An upload of the same content or another process may have been first, so look again under the lock.
		// Files of a workspace that does not exist any more need no lock.
		if err := lockTenantFiles(tx, next[0].TenantID); err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err := due(tx).Where("tenant_id = ?", next[0].TenantID).Limit(maxClaimedFiles).Find(&files).Error; err != nil || len(files) == 0 {
			return err
		}
		ids := make([]uint, len(files))
		for i, file := range files {
			ids[i] = file.ID
		}
		// Without its checksum the file is not found by an upload of the same content, which is stored as a new file.
		return tx.Model(&models.FileUpload{}).Where("id IN ?", ids).
			Updates(map[string]any{"deleting_at": time.Now(), "checksum": gorm.Expr("CONCAT('deleting-', id)")}).Error
	})
	if err != nil {
		return nil, err
	}
	return files, nil
}

func (r *fileUploadRepository) DeleteClaimed(ctx context.Context, file models.FileUpload) error {
	return r.db.WithContext(ctx).Where("deleting_at IS NOT NULL").Delete(&file).Error
}
