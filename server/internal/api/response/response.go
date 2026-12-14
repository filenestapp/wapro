package response

import (
	"fmt"
	"net/http"
	"reflect"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

// SuccessResponse defines the structure for a successful API response.
type SuccessResponse struct {
	Code       int         `json:"code"`
	Data       interface{} `json:"data"`
	Pagination *Pagination `json:"pagination,omitempty"`
}

// ErrorResponse defines the structure for an error API response.
type ErrorResponse struct {
	Code    int         `json:"code"`
	Data    interface{} `json:"data"`
	Message string      `json:"message"`
}

// Pagination defines the structure for pagination information.
type Pagination struct {
	Page       int   `json:"page"`
	PageSize   int   `json:"pageSize"`
	Total      int64 `json:"total"`
	TotalPages int64 `json:"totalPages"`
}

// Respond sends a JSON response.
func Respond(c *gin.Context, httpStatus int, payload interface{}) {
	c.JSON(httpStatus, payload)
}

// Success sends a standard success response with just data.
func Success(c *gin.Context, data interface{}) {
	Respond(c, http.StatusOK, SuccessResponse{
		Code: 0,
		Data: data,
	})
}

// Ok sends a standard success response with a simple message.
func Ok(c *gin.Context) {
	Respond(c, http.StatusOK, SuccessResponse{
		Code: 0,
		Data: "OK",
	})
}

// SuccessWithPagination sends a success response with data and pagination details.
func SuccessWithPagination(c *gin.Context, data interface{}, page, pageSize int, total int64) {
	pagination := &Pagination{
		Page:     page,
		PageSize: pageSize,
		Total:    total,
	}
	if pageSize > 0 {
		pagination.TotalPages = (total + int64(pageSize) - 1) / int64(pageSize)
	} else {
		pagination.TotalPages = 0
	}

	Respond(c, http.StatusOK, SuccessResponse{
		Code:       0,
		Data:       normalizePaginatedData(data),
		Pagination: pagination,
	})
}

func normalizePaginatedData(data interface{}) interface{} {
	if data == nil {
		return []interface{}{}
	}

	value := reflect.ValueOf(data)
	if value.Kind() == reflect.Slice && value.IsNil() {
		return reflect.MakeSlice(value.Type(), 0, 0).Interface()
	}

	return data
}

// Error sends a standard error response.
func Error(c *gin.Context, httpStatus int, errCode int, message string) {
	Respond(c, httpStatus, ErrorResponse{
		Code:    errCode,
		Data:    nil,
		Message: message,
	})
	c.Abort()
}

// UnauthorizedError sends a 401 Unauthorized error response.
func UnauthorizedError(c *gin.Context, message string) {
	Error(c, http.StatusUnauthorized, http.StatusUnauthorized, message)
}

// ForbiddenError sends a 403 Forbidden error response.
func ForbiddenError(c *gin.Context, message string) {
	Error(c, http.StatusForbidden, http.StatusForbidden, message)
}

// NotFoundError sends a 404 Not Found error response.
func NotFoundError(c *gin.Context, message string) {
	Error(c, http.StatusNotFound, http.StatusNotFound, message)
}

// InternalServerError sends a 500 Internal Server Error response.
func InternalServerError(c *gin.Context, message string, err error) {
	// Log error with stack trace
	if err != nil {
		fields := make(map[string]interface{})
		fields["error"] = err
		fields["httpStatus"] = http.StatusInternalServerError
		fields["path"] = c.Request.URL.Path
		fields["method"] = c.Request.Method
		fields["clientIP"] = c.ClientIP()

		// Extract context information
		if tenantID, exists := c.Get("tenantId"); exists {
			fields["tenantId"] = tenantID
		}
		if userID, exists := c.Get("userId"); exists {
			fields["userId"] = userID
		}
		if traceID, exists := c.Get("traceId"); exists {
			fields["traceId"] = traceID
		}
		if requestBody, exists := c.Get("requestBody"); exists {
			fields["requestBody"] = requestBody
		}

		log := logger.GetLogger()
		log.Error(fmt.Sprintf("Internal Server Error: %s", message), fields)
	}

	Error(c, http.StatusInternalServerError, http.StatusInternalServerError, message)
}

// BadRequestError sends a 400 Bad Request error response.
func BadRequestError(c *gin.Context, message string) {
	Error(c, http.StatusBadRequest, http.StatusBadRequest, message)
}
