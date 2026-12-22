package extension

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"gorm.io/gorm"
)

const (
	maxUploadFileSizeBytes   int64 = 50 * 1024 * 1024 // 50 MiB
	maxPresignedExpirySecond int   = 24 * 3600        // 24 hours
)

// UploadHandler handles file upload operations
type UploadHandler struct {
	storageService    *services.S3StorageService
	fileUploadService services.FileUploadService
	translator        *i18n.Manager
	AbstractHandler
}

// NewUploadHandler creates a new upload handler
func NewUploadHandler(storageService *services.S3StorageService, fileUploadService services.FileUploadService, translator *i18n.Manager) *UploadHandler {
	return &UploadHandler{
		storageService:    storageService,
		fileUploadService: fileUploadService,
		translator:        translator,
		AbstractHandler:   *NewAbstractHandler(translator),
	}
}

// UploadRequest represents the upload request structure
type UploadRequest struct {
	Folder   string `form:"folder" binding:"omitempty"`
	Checksum string `form:"checksum" binding:"omitempty"`
}

// UploadFile handles file upload to S3 with deduplication
// @Summary Upload a file to S3 storage with deduplication
// @Description Upload a file to S3-compatible storage with checksum-based deduplication
// @Tags upload
// @Accept multipart/form-data
// @Produce json
// @Param file formData file true "File to upload"
// @Param folder formData string false "Folder path in bucket"
// @Param checksum formData string false "SHA-256 checksum of the file for deduplication"
// @Success 200 {object} models.FileUpload
// @Failure 400 {object} response.ErrorResponse
// @Failure 500 {object} response.ErrorResponse
// @Router /api/upload [post]
func (h *UploadHandler) UploadFile(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req UploadRequest
	if err := c.ShouldBind(&req); err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.validation.failed")
		return
	}

	// Get file from form
	file, err := c.FormFile("file")
	if err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.upload.noFile")
		return
	}
	if file.Size > maxUploadFileSizeBytes {
		response.Error(c, http.StatusRequestEntityTooLarge, http.StatusRequestEntityTooLarge, "File exceeds maximum allowed size")
		return
	}

	// Calculate checksum if not provided
	var checksum string
	if req.Checksum != "" {
		checksum = req.Checksum
	} else {
		checksum, err = services.CalculateChecksum(file)
		if err != nil {
			response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "error.upload.checksumFailed")
			return
		}
	}

	// Scope folder to tenant & user and block traversal / protected prefixes
	folder, err := buildScopedUploadFolder(user, req.Folder)
	if err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, err.Error())
		return
	}

	result, err := h.fileUploadService.UploadFileWithChecksum(c.Request.Context(), user, file, checksum, folder)
	if err != nil {
		log.Printf("Upload with checksum failed - User: %d, File: %v, Size: %d, Error: %s", user.ID, logger.Content(file.Filename), file.Size, logger.SafeErrorText(err))
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "error.upload.failed")
		return
	}

	response.Success(c, result)
}

// UploadMultipleFiles handles multiple file uploads to S3
// @Summary Upload multiple files to S3 storage
// @Description Upload multiple files to S3-compatible storage
// @Tags upload
// @Accept multipart/form-data
// @Produce json
// @Param files formData file true "Files to upload" multiple
// @Param folder formData string false "Folder path in bucket"
// @Success 200 {object} map[string]interface{}
// @Failure 400 {object} response.ErrorResponse
// @Failure 500 {object} response.ErrorResponse
// @Router /api/upload/multiple [post]
func (h *UploadHandler) UploadMultipleFiles(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req UploadRequest
	if err := c.ShouldBind(&req); err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.validation.failed")
		return
	}

	// Get form
	form, err := c.MultipartForm()
	if err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.upload.noFile")
		return
	}

	files := form.File["files"]
	if len(files) == 0 {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.upload.noFile")
		return
	}

	folder, err := buildScopedUploadFolder(user, req.Folder)
	if err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, err.Error())
		return
	}

	// Upload all files
	results := make([]*services.UploadFileResponse, 0, len(files))
	uploadErrors := make([]string, 0)

	for _, file := range files {
		if file.Size > maxUploadFileSizeBytes {
			uploadErrors = append(uploadErrors, fmt.Sprintf("%s: exceeds maximum file size", file.Filename))
			continue
		}
		result, err := h.storageService.UploadFile(c.Request.Context(), file, folder)
		if err != nil {
			uploadErrors = append(uploadErrors, err.Error())
			continue
		}
		results = append(results, result)
	}

	response.Success(c, gin.H{
		"files":   results,
		"total":   len(files),
		"success": len(results),
		"failed":  len(uploadErrors),
		"errors":  uploadErrors,
	})
}

// DeleteFile handles file deletion from S3
// @Summary Delete a file from S3 storage
// @Description Delete a file from S3-compatible storage
// @Tags upload
// @Accept json
// @Produce json
// @Param request body map[string]string true "File key to delete"
// @Success 200 {object} map[string]interface{}
// @Failure 400 {object} response.ErrorResponse
// @Failure 500 {object} response.ErrorResponse
// @Router /api/upload [delete]
func (h *UploadHandler) DeleteFile(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req struct {
		FileKey string `json:"fileKey" binding:"required"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.validation.failed")
		return
	}

	cleanKey, ok := sanitizeFileKey(req.FileKey)
	if !ok {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Forbidden file key")
		return
	}

	// Prefer DB-tracked ownership deletion; allow prefix-owned files (e.g. /multiple) when owned by this user.
	if h.fileUploadService != nil {
		err := h.fileUploadService.DeleteFile(c.Request.Context(), user.ID, cleanKey)
		if err == nil {
			response.Success(c, gin.H{
				"message": "File deleted successfully",
			})
			return
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "error.upload.deleteFailed")
			return
		}
	}

	if !isScopedUserFileKey(user, cleanKey) {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Forbidden: you do not own this file")
		return
	}

	if err := h.storageService.DeleteFile(c.Request.Context(), cleanKey); err != nil {
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "error.upload.deleteFailed")
		return
	}

	response.Success(c, gin.H{
		"message": "File deleted successfully",
	})
}

// GetPresignedURL handles presigned URL generation
// @Summary Get a presigned URL for file access
// @Description Generate a temporary presigned URL for file access
// @Tags upload
// @Accept json
// @Produce json
// @Param request body map[string]interface{} true "File key and expiration"
// @Success 200 {object} map[string]interface{}
// @Failure 400 {object} response.ErrorResponse
// @Failure 500 {object} response.ErrorResponse
// @Router /api/upload/presigned-url [post]
func (h *UploadHandler) GetPresignedURL(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req struct {
		FileKey    string `json:"fileKey" binding:"required"`
		Expiration int    `json:"expiration"` // in seconds, default 3600 (1 hour), max 86400
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.validation.failed")
		return
	}

	cleanKey, ok := sanitizeFileKey(req.FileKey)
	if !ok {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Forbidden: you do not own this file")
		return
	}

	owned := isScopedUserFileKey(user, cleanKey)
	if !owned && h.fileUploadService != nil {
		if hasFile, lookupErr := h.fileUploadService.HasUserFile(c.Request.Context(), user.ID, cleanKey); lookupErr == nil && hasFile {
			owned = true
		}
	}
	if !owned {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Forbidden: you do not own this file")
		return
	}

	if req.Expiration <= 0 {
		req.Expiration = 3600 // default 1 hour
	}
	if req.Expiration > maxPresignedExpirySecond {
		req.Expiration = maxPresignedExpirySecond
	}

	// Generate presigned URL
	url, err := h.storageService.GetPresignedURL(c.Request.Context(), cleanKey,
		time.Duration(req.Expiration)*time.Second)
	if err != nil {
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "error.upload.presignedURLFailed")
		return
	}

	response.Success(c, gin.H{
		"url":        url,
		"fileKey":    req.FileKey,
		"expiration": req.Expiration,
	})
}

// GetFileByChecksum handles file lookup by checksum
// @Summary Get file information by checksum
// @Description Retrieve file information using SHA-256 checksum
// @Tags upload
// @Accept json
// @Produce json
// @Param request body map[string]string true "Checksum to lookup"
// @Success 200 {object} models.FileUpload
// @Failure 400 {object} response.ErrorResponse
// @Failure 404 {object} response.ErrorResponse
// @Failure 500 {object} response.ErrorResponse
// @Router /api/upload/checksum [post]
func (h *UploadHandler) GetFileByChecksum(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req struct {
		Checksum string `json:"checksum" binding:"required"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.validation.failed")
		return
	}

	file, err := h.fileUploadService.GetFileByChecksum(c.Request.Context(), user.ID, req.Checksum)
	if err != nil {
		if err.Error() == "record not found" {
			response.Error(c, http.StatusNotFound, http.StatusNotFound, "error.upload.fileNotFound")
		} else {
			response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "error.upload.lookupFailed")
		}
		return
	}

	response.Success(c, file)
}

func buildScopedUploadFolder(user *models.User, rawFolder string) (string, error) {
	if user == nil {
		return "", errors.New("user is required")
	}
	trimmed := strings.TrimSpace(strings.ReplaceAll(rawFolder, "\\", "/"))
	if trimmed == "" {
		trimmed = "uploads"
	}
	trimmed = strings.Trim(trimmed, "/")
	if strings.Contains(trimmed, "..") || strings.HasPrefix(strings.ToLower(trimmed), "desktop-updates") {
		return "", errors.New("invalid upload folder")
	}

	clean := path.Clean("/" + trimmed)
	clean = strings.TrimPrefix(clean, "/")
	if clean == "" || clean == "." {
		clean = "uploads"
	}
	if strings.HasPrefix(strings.ToLower(clean), "desktop-updates") {
		return "", errors.New("invalid upload folder")
	}

	return fmt.Sprintf("tenants/%d/users/%d/%s", user.TenantID, user.ID, clean), nil
}

func sanitizeFileKey(rawKey string) (string, bool) {
	trimmed := strings.TrimSpace(strings.ReplaceAll(rawKey, "\\", "/"))
	trimmed = strings.TrimPrefix(trimmed, "/")
	if trimmed == "" || strings.Contains(trimmed, "..") {
		return "", false
	}
	clean := path.Clean("/" + trimmed)
	clean = strings.TrimPrefix(clean, "/")
	if clean == "" || clean == "." {
		return "", false
	}
	if strings.HasPrefix(strings.ToLower(clean), "desktop-updates/") || strings.EqualFold(clean, "desktop-updates") {
		return "", false
	}
	return clean, true
}

func isScopedUserFileKey(user *models.User, cleanKey string) bool {
	if user == nil || cleanKey == "" {
		return false
	}
	prefix := fmt.Sprintf("tenants/%d/users/%d/", user.TenantID, user.ID)
	return strings.HasPrefix(cleanKey, prefix)
}
