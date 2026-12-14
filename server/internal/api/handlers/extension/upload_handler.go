package extension

import (
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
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
	Folder  string `form:"folder" binding:"omitempty"`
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

	// Set default folder if not provided
	folder := req.Folder
	if folder == "" {
		folder = "uploads"
	}

	// Upload file with deduplication
	fmt.Printf("DEBUG UPLOAD: Starting upload - UserID: %d, FileName: %s, Checksum: %s, Folder: %s\n", user.ID, file.Filename, checksum, folder)

	result, err := h.fileUploadService.UploadFileWithChecksum(c.Request.Context(), user, file, checksum, folder)
	if err != nil {
		// Log detailed error for debugging
		fmt.Printf("DEBUG UPLOAD: Upload failed - Error: %v\n", err)
		log.Printf("Upload with checksum failed - User: %d, File: %s, Error: %v", user.ID, file.Filename, err)
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "error.upload.failed")
		return
	}

	fmt.Printf("DEBUG UPLOAD: Upload successful - FileKey: %s, URL: %s\n", result.FileKey, result.FileURL)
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

	// Set default folder if not provided
	folder := req.Folder
	if folder == "" {
		folder = "uploads"
	}

	// Upload all files
	results := make([]*services.UploadFileResponse, 0, len(files))
	errors := make([]string, 0)

	for _, file := range files {
		result, err := h.storageService.UploadFile(c.Request.Context(), file, folder)
		if err != nil {
			errors = append(errors, err.Error())
			continue
		}
		results = append(results, result)
	}

	response.Success(c, gin.H{
		"files":   results,
		"total":   len(files),
		"success": len(results),
		"failed":  len(errors),
		"errors":  errors,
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
	var req struct {
		FileKey string `json:"fileKey" binding:"required"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.validation.failed")
		return
	}

	err := h.storageService.DeleteFile(c.Request.Context(), req.FileKey)
	if err != nil {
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
	var req struct {
		FileKey    string `json:"fileKey" binding:"required"`
		Expiration int    `json:"expiration"` // in seconds, default 3600 (1 hour)
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "error.validation.failed")
		return
	}

	if req.Expiration <= 0 {
		req.Expiration = 3600 // default 1 hour
	}

	// Generate presigned URL
	url, err := h.storageService.GetPresignedURL(c.Request.Context(), req.FileKey,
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
