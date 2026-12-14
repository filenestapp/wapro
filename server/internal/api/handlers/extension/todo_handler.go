package extension

import (
	"errors"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type TodoHandler struct {
	todos      services.CloudTodoService
	translator *i18n.Manager
	AbstractHandler
}

func NewTodoHandler(service services.CloudTodoService, translator *i18n.Manager) *TodoHandler {
	return &TodoHandler{todos: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

func (h *TodoHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	todos, err := h.todos.ListTodos(c.Request.Context(), tenant)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"todos": todos})
}

func (h *TodoHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req todoRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	if strings.TrimSpace(req.ID) == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = strings.TrimSpace(req.ID)

	user := h.mustUser(c)
	if user == nil {
		return
	}

	created, err := h.todos.UpsertTodo(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *TodoHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	todoID := strings.TrimSpace(c.Param("todoId"))
	if todoID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req todoRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = todoID

	updated, err := h.todos.UpsertTodo(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *TodoHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	todoID := strings.TrimSpace(c.Param("todoId"))
	if todoID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	if err := h.todos.DeleteTodo(c.Request.Context(), tenant, user, todoID); err != nil {
		switch {
		case errors.Is(err, services.ErrTodoMissingID):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *TodoHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	todos, err := h.todos.ListTodosByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"todos": todos})
}

func (h *TodoHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req todoRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	if strings.TrimSpace(req.ID) == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = strings.TrimSpace(req.ID)

	created, err := h.todos.UpsertTodoByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *TodoHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	todoID := strings.TrimSpace(c.Param("todoId"))
	if todoID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req todoRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = todoID

	updated, err := h.todos.UpsertTodoByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *TodoHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	todoID := strings.TrimSpace(c.Param("todoId"))
	if todoID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.todos.DeleteTodoByUser(c.Request.Context(), user, todoID); err != nil {
		switch {
		case errors.Is(err, services.ErrTodoMissingID):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *TodoHandler) requestToDTO(req todoRequest) services.TodoInput {
	var dueDate *time.Time
	if req.DueDate != nil && *req.DueDate != "" {
		if parsed, err := time.Parse(time.RFC3339, *req.DueDate); err == nil {
			dueDate = &parsed
		}
	}

	var executedAt *time.Time
	if req.ExecutedAt != nil && *req.ExecutedAt != "" {
		if parsed, err := time.Parse(time.RFC3339, *req.ExecutedAt); err == nil {
			executedAt = &parsed
		}
	}

	return services.TodoInput{
		ID:         req.ID,
		Title:      req.Title,
		Completed:  req.Completed,
		ContactIDs: req.ContactIDs,
		DueDate:    dueDate,
		Version:    req.Version,
		// Auto-execution fields
		AutoExecute:     req.AutoExecute,
		ExecutionConfig: req.ExecutionConfig,
		Executed:        req.Executed,
		ExecutedAt:      executedAt,
		ExecutionError:  req.ExecutionError,
		// Message link field
		MessageID: req.MessageID,
	}
}

type todoRequest struct {
	ID         string  `json:"id"`
	Title      string  `json:"title" binding:"required"`
	Completed  bool    `json:"completed"`
	ContactIDs []string `json:"contactIds"`
	DueDate    *string `json:"dueDate"`
	Version    uint    `json:"version"`
	// Auto-execution fields
	AutoExecute     bool        `json:"autoExecute"`
	ExecutionConfig interface{} `json:"executionConfig"`
	Executed        bool        `json:"executed"`
	ExecutedAt      *string     `json:"executedAt"`
	ExecutionError  string      `json:"executionError"`
	// Message link field
	MessageID string `json:"messageId"`
}
