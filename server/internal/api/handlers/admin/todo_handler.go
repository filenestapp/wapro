package admin

import (
	"errors"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminTodoHandler struct {
	service    services.AdminTodoService
	translator *i18n.Manager
}

func NewAdminTodoHandler(service services.AdminTodoService, translator *i18n.Manager) *AdminTodoHandler {
	return &AdminTodoHandler{
		service:    service,
		translator: translator,
	}
}

func (h *AdminTodoHandler) ListTodos(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "10"))
	search := c.Query("search")
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	userID := c.Query("userId")

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 10
	}

	tenantFilter := ""
	if tenantID != nil {
		tenantFilter = strconv.FormatUint(uint64(*tenantID), 10)
	}

	todos, total, err := h.service.ListTodos(c.Request.Context(), page, limit, search, tenantFilter, userID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.todo.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, todos, page, limit, total)
}

func (h *AdminTodoHandler) GetTodo(c *gin.Context) {
	id := c.Param("id")

	todo, err := h.service.GetTodo(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.todo.getFailed"), err)
		return
	}

	if todo == nil {
		response.NotFoundError(c, h.t(c, "error.todo.notFound"))
		return
	}

	if !ensureTenantAccess(c, todo.TenantID) {
		return
	}

	response.Success(c, todo)
}

func (h *AdminTodoHandler) DeleteTodo(c *gin.Context) {
	id := c.Param("id")

	todo, err := h.service.GetTodo(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.todo.getFailed"), err)
		return
	}
	if todo == nil {
		response.NotFoundError(c, h.t(c, "error.todo.notFound"))
		return
	}
	if !ensureTenantAccess(c, todo.TenantID) {
		return
	}

	if err := h.service.DeleteTodo(c.Request.Context(), id); err != nil {
		response.InternalServerError(c, h.t(c, "error.todo.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminTodoHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
