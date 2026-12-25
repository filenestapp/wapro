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

// inWorkspace finds users who can sign in, and seats that are being handed over: the next member gets their data. It needs
// the time. An empty status counts as active, as at sign-in.
const inWorkspace = `(COALESCE(users.status, '') IN ('', 'active')
	OR EXISTS (SELECT 1 FROM seat_invitations WHERE handover_user_id = users.id AND expires_at > ?))`

func entryOfFormerUser(db *gorm.DB) *gorm.DB {
	now := time.Now()
	return db.Where(`cloud_media.is_deleted = false
		AND NOT EXISTS (SELECT 1 FROM users WHERE users.id = cloud_media.user_id AND users.tenant_id = cloud_media.tenant_id AND `+inWorkspace+`)
		AND EXISTS (SELECT 1 FROM users WHERE users.tenant_id = cloud_media.tenant_id AND `+inWorkspace+` AND `+AccountOwnerCondition+`)
		AND EXISTS (SELECT 1 FROM file_uploads WHERE file_uploads.tenant_id = cloud_media.tenant_id AND file_uploads.file_url = cloud_media.url)`,
		now, now)
}

// ErrFileDeleting refuses an upload that ended when the server was deleting the file. Another upload stores a new file.
var ErrFileDeleting = errors.New("file is being deleted")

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
	// MarkStored returns a *StorageLimitError if the file was deleted meanwhile and there is no room to keep it, and
	// ErrFileDeleting if it is too late to keep it.
	MarkStored(ctx context.Context, file *models.FileUpload, userID uint, limitBytes int64) error
	// StorageUsed is what the files of a workspace take, with the uploads that are running.
	StorageUsed(ctx context.Context, tenantID uint) (int64, error)
	// AddMissingEntries lists files in the media library of their user whose app never did, or in the one of the
	// workspace owner if the user has left the workspace. Only there the user can
	// delete them, and they may be in use, for example in a message or as an icon.
	AddMissingEntries(ctx context.Context) error
	// MoveEntriesOfFormerUsers gives the files of users who have left a workspace to its owner. Nobody else could
	// delete them.
	MoveEntriesOfFormerUsers(ctx context.Context) error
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

func isReleased(tx *gorm.DB, fileID uint) (bool, error) {
	var released int64
	err := tx.Model(&models.FileUpload{}).Where("id = ?", fileID).Where(releasedFile).Count(&released).Error
	return released > 0, err
}

func (r *fileUploadRepository) Reserve(ctx context.Context, file models.FileUpload, limitBytes int64) (*models.FileUpload, error) {
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockTenantFiles(tx, file.TenantID); err != nil {
			return err
		}
		now, uploader := time.Now(), file.UserID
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
			released, err := isReleased(tx, existing.ID)
			if err != nil {
				return err
			}
			if released && used+existing.FileSize > limitBytes {
				return &StorageLimitError{UsedBytes: used, LimitBytes: limitBytes}
			}
			if released {
				existing.UserID = file.UserID // The others have deleted it.
			}
			existing.UploadCount++
			existing.LastUploadAt = now
			existing.ReleasedAt = nil
			file = existing
			if err := tx.Model(&existing).Select("user_id", "upload_count", "last_upload_at", "released_at").Updates(&existing).Error; err != nil {
				return err
			}
			return noteUpload(tx, existing.ID, uploader)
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

func (r *fileUploadRepository) MarkStored(ctx context.Context, file *models.FileUpload, userID uint, limitBytes int64) error {
	now := time.Now()
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockTenantFiles(tx, file.TenantID); err != nil {
			return err
		}
		var stored models.FileUpload
		if err := tx.Select("id", "deleting_at").Where("id = ?", file.ID).Take(&stored).Error; err != nil {
			return err
		}
		if stored.DeletingAt != nil {
			return ErrFileDeleting
		}
		// Another device can have stored the same file and deleted it before this upload ended.
		released, err := isReleased(tx, file.ID)
		if err != nil {
			return err
		}
		if released {
			used, err := storageUsed(tx, file.TenantID, now)
			if err != nil {
				return err
			}
			if used+file.FileSize > limitBytes {
				return &StorageLimitError{UsedBytes: used, LimitBytes: limitBytes}
			}
		}
		if err := tx.Model(&models.FileUpload{}).Where("id = ? AND released_at IS NOT NULL", file.ID).
			Updates(map[string]any{"released_at": nil, "user_id": userID}).Error; err != nil {
			return err
		}
		result := tx.Model(&models.FileUpload{}).Where("id = ?", file.ID).Update("stored_at", now)
		if result.Error != nil {
			return result.Error
		}
		file.StoredAt = &now
		if result.RowsAffected == 0 {
			// Another upload stored it at the same second, or the file was deleted meanwhile.
			if err := tx.Where("id = ? AND stored_at IS NOT NULL", file.ID).Take(file).Error; err != nil {
				return err
			}
		}
		return noteUpload(tx, file.ID, userID)
	})
}

func noteUpload(tx *gorm.DB, fileID, userID uint) error {
	return tx.Clauses(clause.OnConflict{UpdateAll: true}).
		Create(&models.FileUploadUser{FileUploadID: fileID, UserID: userID, UploadedAt: time.Now()}).Error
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
	var failed error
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
			userID, err := userOrOwner(tx, file.TenantID, file.UserID)
			if err != nil {
				return err
			}
			if userID == 0 {
				userID = file.UserID // Without an owner an administrator still finds the file in the portal.
			}
			return tx.Create(&models.CloudMedia{
				TenantID: file.TenantID, UserID: userID, MediaID: "media_" + uuid.NewString(),
				Name: file.FileName, OriginalName: file.FileName, Type: mediaType(file.ContentType), Size: file.FileSize,
				Url: file.FileURL, MimeType: file.ContentType, Tags: datatypes.JSON("[]"), Checksum: file.Checksum,
				Version: 1, DataUpdatedAt: time.Now(), Source: "server",
			}).Error
		})
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			failed = err // The others do not wait for it.
		}
	}
	return failed
}

// userOrOwner returns the user while they are in the workspace, else its owner, else 0.
func userOrOwner(tx *gorm.DB, tenantID, userID uint) (uint, error) {
	var users []models.User
	err := tx.Select("id").Where("tenant_id = ? AND "+inWorkspace, tenantID, time.Now()).
		Where("(id = ? OR ("+AccountOwnerCondition+"))", userID).Order("id").Find(&users).Error
	if err != nil || len(users) == 0 {
		return 0, err
	}
	for _, user := range users {
		if user.ID == userID {
			return userID, nil
		}
	}
	return users[0].ID, nil
}

func (r *fileUploadRepository) MoveEntriesOfFormerUsers(ctx context.Context) error {
	db := r.db.WithContext(ctx)
	var entries []models.CloudMedia
	if err := entryOfFormerUser(db).Select("id", "tenant_id").Find(&entries).Error; err != nil {
		return err
	}
	var failed error
	for _, found := range entries {
		err := db.Transaction(func(tx *gorm.DB) error {
			if err := lockTenantFiles(tx, found.TenantID); err != nil {
				return err
			}
			var entry models.CloudMedia
			if err := entryOfFormerUser(tx).Where("id = ?", found.ID).Take(&entry).Error; err != nil {
				return err
			}
			ownerID, err := userOrOwner(tx, entry.TenantID, entry.UserID)
			if err != nil || ownerID == 0 || ownerID == entry.UserID {
				return err
			}
			var listed int64
			if err := tx.Model(&models.CloudMedia{}).Where("tenant_id = ? AND user_id = ? AND url = ? AND is_deleted = ?",
				entry.TenantID, ownerID, entry.Url, false).Count(&listed).Error; err != nil {
				return err
			}
			// Deleted for the user, whose devices would keep it otherwise if the user comes back.
			if err := tx.Model(&models.CloudMedia{}).Where("id = ?", entry.ID).Updates(deletedEntry()).Error; err != nil {
				return err
			}
			if err := deletedAgain(tx, &entry); err != nil || listed > 0 {
				return err
			}
			entry.BaseModel = models.BaseModel{}
			entry.UserID, entry.MediaID = ownerID, "media_"+uuid.NewString()
			entry.Version, entry.DataUpdatedAt, entry.Source = 1, time.Now(), "server"
			return tx.Create(&entry).Error
		})
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			failed = err
		}
	}
	return failed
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
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		deleted := tx.Where("deleting_at IS NOT NULL").Delete(&file)
		if deleted.Error != nil || deleted.RowsAffected == 0 {
			return deleted.Error
		}
		return tx.Where("file_upload_id = ?", file.ID).Delete(&models.FileUploadUser{}).Error
	})
}
