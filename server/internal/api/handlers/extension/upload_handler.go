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
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

const (
	maxUploadFileBytes int64 = 20 * 1024 * 1024
	// MaxUploadBody leaves room for the form around the largest file.
	MaxUploadBody = maxUploadFileBytes + 1024*1024
	// UploadBudget lets the largest file arrive over a slow connection. The storage of an upload is reserved for longer.
	UploadBudget = 5 * time.Minute
)

// UploadHandler handles file upload operations
type UploadHandler struct {
	fileUploadService services.FileUploadService
	AbstractHandler
}

// NewUploadHandler creates a new upload handler
func NewUploadHandler(fileUploadService services.FileUploadService, translator *i18n.Manager) *UploadHandler {
	return &UploadHandler{
		fileUploadService: fileUploadService,
		AbstractHandler:   *NewAbstractHandler(translator),
	}
}

// UploadFile stores a file of the workspace
// @Summary Upload a file
// @Description Stores a file, or returns the file of the workspace that has the same content
// @Tags upload
// @Accept multipart/form-data
// @Produce json
// @Param file formData file true "File to upload, at most 20 MB"
// @Param folder formData string false "Folder path in bucket"
// @Success 200 {object} models.FileUpload
// @Failure 400 {object} response.ErrorResponse
// @Failure 402 {object} response.ErrorResponse
// @Failure 413 {object} response.ErrorResponse
// @Failure 500 {object} response.ErrorResponse
// @Router /api/upload [post]
func (h *UploadHandler) UploadFile(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	file, err := c.FormFile("file")
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) || err == nil && file.Size > maxUploadFileBytes {
		c.AbortWithStatusJSON(http.StatusRequestEntityTooLarge, gin.H{
			"code":       "FILE_TOO_LARGE",
			"limitBytes": maxUploadFileBytes,
			"message":    "A file can have at most 20 MB.",
		})
		return
	}
	if err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.upload.noFile")
		return
	}

	// Scope folder to tenant & user and block traversal / protected prefixes
	folder, err := buildScopedUploadFolder(user, c.PostForm("folder"))
	if err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, err.Error())
		return
	}

	result, err := h.fileUploadService.UploadFile(c.Request.Context(), user, file, folder)
	var full *repositories.StorageLimitError
	if errors.As(err, &full) {
		c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
			"code":       "STORAGE_LIMIT_REACHED",
			"usedBytes":  full.UsedBytes,
			"limitBytes": full.LimitBytes,
			"message":    "The cloud storage of your plan has no room for this file.",
		})
		return
	}
	if err != nil {
		log.Printf("Upload failed - User: %d, File: %v, Size: %d, Error: %s", user.ID, logger.Content(file.Filename), file.Size, logger.SafeErrorText(err))
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "error.upload.failed")
		return
	}

	response.Success(c, result)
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
