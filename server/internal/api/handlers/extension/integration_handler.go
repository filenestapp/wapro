package extension

import (
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/integrations"
)

const integrationMaxBody = 256 << 10

// IntegrationHandler serves /api/integrations (contract section 4.4).
type IntegrationHandler struct {
	service *integrations.Service
	auth    *services.AuthService
}

func NewIntegrationHandler(service *integrations.Service, auth *services.AuthService) *IntegrationHandler {
	return &IntegrationHandler{service: service, auth: auth}
}

// Register adds the routes to a group that already requires sign-in and the plan feature.
func (h *IntegrationHandler) Register(group *gin.RouterGroup) {
	group.Use(middleware.MaxBodySize(integrationMaxBody), h.available)
	group.GET("/connections", h.listConnections)
	group.POST("/connections", h.createConnection)
	group.PUT("/connections/:id", h.updateConnection)
	group.DELETE("/connections/:id", h.deleteConnection)
	group.GET("/actions", h.listActions)
	group.POST("/actions", h.createAction)
	group.PUT("/actions/:id", h.updateAction)
	group.DELETE("/actions/:id", h.deleteAction)
	group.POST("/actions/test", h.testAction)
	group.POST("/actions/:id/run", h.runAction)
	group.GET("/runs", h.listRuns)
}

func (h *IntegrationHandler) available(c *gin.Context) {
	if !h.service.Available() {
		integrationFailure(c, integrations.ErrUnavailable)
	}
}

// caller reads the user of the request. It answers the request itself when it returns false.
func (h *IntegrationHandler) caller(c *gin.Context) (integrations.Caller, bool) {
	value, _ := c.Get(string(middleware.UserContextKey))
	user, ok := value.(*models.User)
	if !ok || user == nil || user.TenantID == 0 {
		response.UnauthorizedError(c, "error.auth.invalidToken")
		return integrations.Caller{}, false
	}
	permissions, err := h.auth.PermissionsForUser(c.Request.Context(), user.ID)
	if err != nil {
		response.InternalServerError(c, "Permissions could not be read", err)
		return integrations.Caller{}, false
	}
	return integrations.Caller{TenantID: user.TenantID, UserID: user.ID, Owner: user.Role == "owner",
		CanEdit: permissions.Operations["credentials:update"]}, true
}

// readIntegrationBody keeps numbers as they are written. It answers 400 itself when it returns
// false, without repeating what was sent.
func readIntegrationBody(c *gin.Context, into any) bool {
	decoder := json.NewDecoder(c.Request.Body)
	decoder.UseNumber()
	err := decoder.Decode(into)
	if err == nil {
		if _, more := decoder.Token(); more != io.EOF {
			err = errors.New("more than one JSON value")
		}
	}
	if err != nil {
		response.BadRequestError(c, "The request body is not valid or too large")
		return false
	}
	return true
}

var integrationRunMessages = map[string]string{
	integrations.FailAuth:        "The external system refused the sign-in data",
	integrations.FailNotFound:    "The external system did not find the address or record",
	integrations.FailRateLimited: "The external system received too many requests",
	integrations.FailRejected:    "The external system rejected the request",
	integrations.FailUpstream:    "The external system reported an error",
	integrations.FailUnreachable: "The external system could not be reached",
	integrations.FailTimeout:     "The external system did not answer in time",
	integrations.FailBlocked:     "The address is not public",
	integrations.FailRedirect:    "The external system redirected the request",
	integrations.FailNoSecret:    "The sign-in data has to be entered again",
	integrations.FailAnswer:      "The answer of the external system could not be read",
}

func integrationFailure(c *gin.Context, err error) {
	var input *integrations.InputError
	var rate *integrations.RateError
	var run *integrations.RunError
	coded := func(status int, code, message string) {
		c.AbortWithStatusJSON(status, gin.H{"code": code, "message": message, "data": nil})
	}
	switch {
	case errors.As(err, &input):
		response.BadRequestError(c, input.Error())
	case errors.As(err, &rate):
		wait := int(math.Ceil(rate.Wait.Seconds()))
		c.Header("Retry-After", strconv.Itoa(wait))
		c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
			"code": http.StatusTooManyRequests, "message": "Too many runs", "data": nil, "retryAfterSeconds": wait,
		})
	case errors.As(err, &run):
		c.AbortWithStatusJSON(http.StatusBadGateway, gin.H{
			"code": "INTEGRATION_RUN_FAILED", "message": integrationRunMessages[run.Type],
			"data": gin.H{"runId": run.RunID, "type": run.Type, "upstreamStatus": run.UpstreamStatus, "retryable": run.Retryable},
		})
	case errors.Is(err, integrations.ErrForbidden):
		response.ForbiddenError(c, "You cannot change this connection or its actions")
	case errors.Is(err, integrations.ErrNotFound):
		coded(http.StatusNotFound, "INTEGRATION_NOT_FOUND", "The connection, action or run does not exist")
	case errors.Is(err, integrations.ErrChanged):
		coded(http.StatusConflict, "INTEGRATION_CHANGED", "It was changed in the meantime. Reload it before saving")
	case errors.Is(err, integrations.ErrLimit):
		coded(http.StatusConflict, "INTEGRATION_LIMIT_REACHED", "The workspace has the most connections or actions it can have")
	case errors.Is(err, integrations.ErrStopping):
		coded(http.StatusServiceUnavailable, "INTEGRATION_UNAVAILABLE", "The server is stopping. Nothing was sent")
	case errors.Is(err, integrations.ErrUnavailable):
		coded(http.StatusServiceUnavailable, "INTEGRATION_UNAVAILABLE", "Integrations are not set up on this server")
	default:
		response.InternalServerError(c, "The request could not be completed", err)
	}
}

func integrationAnswer(c *gin.Context, data any, err error) {
	if err != nil {
		integrationFailure(c, err)
		return
	}
	response.Success(c, data)
}

// change handles a request that has a body.
func change[Input, View any](h *IntegrationHandler, c *gin.Context, do func(integrations.Caller, Input) (View, error)) {
	caller, ok := h.caller(c)
	if !ok {
		return
	}
	var input Input
	if !readIntegrationBody(c, &input) {
		return
	}
	view, err := do(caller, input)
	integrationAnswer(c, view, err)
}

func (h *IntegrationHandler) listConnections(c *gin.Context) {
	if caller, ok := h.caller(c); ok {
		views, err := h.service.Connections(c.Request.Context(), caller)
		integrationAnswer(c, views, err)
	}
}

func (h *IntegrationHandler) createConnection(c *gin.Context) {
	change(h, c, func(caller integrations.Caller, input integrations.ConnectionInput) (*integrations.Connection, error) {
		return h.service.CreateConnection(c.Request.Context(), caller, input)
	})
}

func (h *IntegrationHandler) updateConnection(c *gin.Context) {
	change(h, c, func(caller integrations.Caller, input integrations.ConnectionInput) (*integrations.Connection, error) {
		return h.service.UpdateConnection(c.Request.Context(), caller, c.Param("id"), input)
	})
}

func (h *IntegrationHandler) deleteConnection(c *gin.Context) {
	if caller, ok := h.caller(c); ok {
		integrationAnswer(c, gin.H{"deleted": true}, h.service.DeleteConnection(c.Request.Context(), caller, c.Param("id")))
	}
}

func (h *IntegrationHandler) listActions(c *gin.Context) {
	if caller, ok := h.caller(c); ok {
		views, err := h.service.Actions(c.Request.Context(), caller)
		integrationAnswer(c, views, err)
	}
}

func (h *IntegrationHandler) createAction(c *gin.Context) {
	change(h, c, func(caller integrations.Caller, input integrations.ActionInput) (*integrations.Action, error) {
		return h.service.CreateAction(c.Request.Context(), caller, input)
	})
}

func (h *IntegrationHandler) updateAction(c *gin.Context) {
	change(h, c, func(caller integrations.Caller, input integrations.ActionInput) (*integrations.Action, error) {
		return h.service.UpdateAction(c.Request.Context(), caller, c.Param("id"), input)
	})
}

func (h *IntegrationHandler) deleteAction(c *gin.Context) {
	if caller, ok := h.caller(c); ok {
		integrationAnswer(c, gin.H{"deleted": true}, h.service.DeleteAction(c.Request.Context(), caller, c.Param("id")))
	}
}

type integrationRunRequest struct {
	Input map[string]any `json:"input"`
}

type integrationTestRequest struct {
	Action integrations.ActionInput `json:"action"`
	Input  map[string]any           `json:"input"`
}

// extendIntegrationDeadline leaves time to answer after the longest run.
func extendIntegrationDeadline(c *gin.Context) func(time.Duration) {
	return func(timeout time.Duration) { middleware.ExtendRequestDeadline(c, timeout+30*time.Second) }
}

func (h *IntegrationHandler) testAction(c *gin.Context) {
	change(h, c, func(caller integrations.Caller, body integrationTestRequest) (*integrations.RunResult, error) {
		return h.service.Test(c.Request.Context(), caller, body.Action, body.Input, extendIntegrationDeadline(c))
	})
}

func (h *IntegrationHandler) runAction(c *gin.Context) {
	change(h, c, func(caller integrations.Caller, body integrationRunRequest) (*integrations.RunResult, error) {
		return h.service.Run(c.Request.Context(), caller, c.Param("id"), body.Input, extendIntegrationDeadline(c))
	})
}

func (h *IntegrationHandler) listRuns(c *gin.Context) {
	caller, ok := h.caller(c)
	if !ok {
		return
	}
	limit, err := strconv.Atoi(c.DefaultQuery("limit", "0"))
	if err != nil {
		response.BadRequestError(c, "limit must be a number")
		return
	}
	runs, err := h.service.Runs(c.Request.Context(), caller, c.Query("actionId"), c.Query("before"), limit)
	integrationAnswer(c, runs, err)
}
