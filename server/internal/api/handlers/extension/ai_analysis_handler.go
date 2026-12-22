package extension

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AIAnalysisHandler struct {
	service    services.AIAnalysisService
	translator *i18n.Manager
	AbstractHandler
}

func NewAIAnalysisHandler(service services.AIAnalysisService, translator *i18n.Manager) *AIAnalysisHandler {
	return &AIAnalysisHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

// analysisStreamLimit is how long a report may stream, well beyond APP_WRITE_TIMEOUT.
const analysisStreamLimit = 10 * time.Minute

// analysisHeartbeat is how often a waiting stream shows that it is alive. Clients give up after a minute of silence.
var analysisHeartbeat = 10 * time.Second

type AnalyzeRequest struct {
	Contacts      []services.ContactInfo `json:"contacts" binding:"required"`
	MessageCount  int                    `json:"messageCount" binding:"required"`
	PromptID      string                 `json:"promptId" binding:"required"`
	PromptName    string                 `json:"promptName" binding:"required"`
	PromptContent string                 `json:"promptContent" binding:"required"`
	SystemPrompt  string                 `json:"systemPrompt"` // Optional system prompt override
	Messages      []services.Message     `json:"messages" binding:"required"`
}

type AnalyzeSyncResponse struct {
	Content string `json:"content"`
	Status  string `json:"status"`
}

// AnalyzeConversationsSync handles conversation analysis with synchronous (non-streaming) response
func (h *AIAnalysisHandler) AnalyzeConversationsSync(c *gin.Context) {
	var req AnalyzeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Validate request
	if len(req.Contacts) == 0 {
		response.BadRequestError(c, "at least one contact is required")
		return
	}

	if len(req.Messages) == 0 {
		response.BadRequestError(c, "at least one message is required")
		return
	}

	// Create context with extended timeout for AI analysis
	ctx := c.Request.Context()

	// Prepare service request
	analysisRequest := services.AnalysisRequest{
		Contacts:      req.Contacts,
		MessageCount:  req.MessageCount,
		PromptID:      req.PromptID,
		PromptName:    req.PromptName,
		PromptContent: req.PromptContent,
		Messages:      req.Messages,
	}

	// Log request details
	fmt.Printf("Starting AI analysis (sync) for %d contacts, %d messages\n", len(req.Contacts), len(req.Messages))

	// Buffer to collect all chunks
	var buffer bytes.Buffer
	var finalError error

	// Stream callback function to collect all chunks with progress tracking
	chunkCount := 0
	streamCallback := func(chunk string) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
			if chunk != "" {
				buffer.WriteString(chunk)
				chunkCount++
				// Log progress every 10 chunks to avoid too much logging
				if chunkCount%10 == 0 {
					fmt.Printf("Analysis progress: received %d chunks, buffer size: %d bytes\n", chunkCount, buffer.Len())
				}
			}
			return nil
		}
	}

	// Run analysis synchronously with better error handling
	startTime := time.Now()
	err := h.service.AnalyzeConversations(ctx, analysisRequest, req.SystemPrompt, streamCallback)
	duration := time.Since(startTime)

	if err != nil {
		fmt.Printf("AI analysis service error (sync) after %v: %v\n", duration, logger.SafeErrorText(err))
		finalError = err
	} else {
		fmt.Printf("AI analysis service completed successfully (sync) in %v, chunks: %d, buffer size: %d bytes\n", duration, chunkCount, buffer.Len())
	}

	// Prepare response
	responseData := AnalyzeSyncResponse{
		Content: buffer.String(),
		Status:  "completed",
	}

	// Check if we got any content even if there was an error
	if finalError != nil {
		if buffer.Len() > 0 {
			// Partial success - return what we got
			responseData.Status = "partial"
			responseData.Content = buffer.String() + "\n\n⚠️ Analysis completed with errors: " + services.AIErrorMessage(finalError)
			fmt.Printf("Returning partial results due to error: %d bytes\n", buffer.Len())
			response.Success(c, responseData)
			return
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), finalError)
			return
		}
	}

	// Ensure we have some content to return
	if buffer.Len() == 0 {
		responseData.Status = "error"
		responseData.Content = "Analysis completed but no content was generated"
		response.InternalServerError(c, h.t(c, "error.internal"), fmt.Errorf("no content generated"))
		return
	}

	fmt.Printf("Successfully returning analysis results: %d bytes\n", buffer.Len())
	response.Success(c, responseData)
}

// AnalyzeConversations handles conversation analysis with Server-Sent Events streaming
func (h *AIAnalysisHandler) AnalyzeConversations(c *gin.Context) {
	// Without this the server closes the connection after APP_WRITE_TIMEOUT, in the middle of the report.
	// It comes first because reading the messages can be slow too, and the credits are already used.
	middleware.ExtendRequestDeadline(c, analysisStreamLimit)

	var req AnalyzeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Validate request
	if len(req.Contacts) == 0 {
		response.BadRequestError(c, "at least one contact is required")
		return
	}

	if len(req.Messages) == 0 {
		response.BadRequestError(c, "at least one message is required")
		return
	}

	// Set headers for SSE
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("Transfer-Encoding", "chunked")
	c.Header("X-Accel-Buffering", "no") // Disable nginx buffering

	// Ends the analysis when this handler returns, for example after a failed write
	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()

	// Create flusher
	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		response.InternalServerError(c, h.t(c, "error.internal"), fmt.Errorf("streaming not supported"))
		return
	}

	// Prepare service request
	analysisRequest := services.AnalysisRequest{
		Contacts:      req.Contacts,
		MessageCount:  req.MessageCount,
		PromptID:      req.PromptID,
		PromptName:    req.PromptName,
		PromptContent: req.PromptContent,
		Messages:      req.Messages,
	}

	// Send initial event
	fmt.Fprintf(c.Writer, "event: start\ndata: {\"status\":\"started\"}\n\n")
	flusher.Flush()

	// Send periodic heartbeat to keep connection alive (shorter interval)
	heartbeatTicker := time.NewTicker(analysisHeartbeat)
	defer heartbeatTicker.Stop()

	// Log request details
	fmt.Printf("Starting AI analysis for %d contacts, %d messages\n", len(req.Contacts), len(req.Messages))

	// Only this handler's goroutine writes to the response. The analysis hands its text over.
	chunks := make(chan string)
	streamCallback := func(chunk string) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case chunks <- chunk:
			return nil
		}
	}

	// Start analysis in goroutine with heartbeat
	errChan := make(chan error, 1)

	go func() {
		defer func() {
			if r := recover(); r != nil {
				fmt.Printf("Panic recovered in AI analysis: %v\n", logger.PanicSummary(r))
				errChan <- errors.New("analysis panic")
			} else {
				close(errChan)
			}
		}()

		fmt.Printf("Starting AI analysis service call\n")
		err := h.service.AnalyzeConversations(ctx, analysisRequest, req.SystemPrompt, streamCallback)
		if err != nil {
			fmt.Printf("AI analysis service error: %v\n", logger.SafeErrorText(err))
		} else {
			fmt.Printf("AI analysis service completed successfully\n")
		}
		errChan <- err
	}()

	// Handle streaming with heartbeat
	for {
		select {
		case <-ctx.Done():
			fmt.Printf("Context cancelled, ending stream\n")
			return

		case chunk := <-chunks:
			// Ensure chunk data is safe for SSE - encode newlines within data
			safeChunk := strings.ReplaceAll(chunk, "\n", "\\n")
			safeChunk = strings.ReplaceAll(safeChunk, "\r", "\\r")

			// Send chunk as SSE event
			if _, err := fmt.Fprintf(c.Writer, "event: chunk\ndata: %s\n\n", safeChunk); err != nil {
				fmt.Printf("Error sending chunk: %v\n", logger.SafeErrorText(err))
				return
			}
			flusher.Flush()

		case err := <-errChan:
			if err != nil {
				// Send error event
				fmt.Printf("Sending error event: %v\n", logger.SafeErrorText(err))
				data, _ := json.Marshal(map[string]string{"error": services.AIErrorMessage(err)})
				_, writeErr := fmt.Fprintf(c.Writer, "event: error\ndata: %s\n\n", data)
				if writeErr != nil {
					fmt.Printf("Error writing error event: %v\n", logger.SafeErrorText(writeErr))
				}
				flusher.Flush()
				return
			}

			// Send completion event
			fmt.Printf("Sending completion event\n")
			_, err = fmt.Fprintf(c.Writer, "event: end\ndata: {\"status\":\"completed\"}\n\n")
			if err != nil {
				fmt.Printf("Error writing completion event: %v\n", logger.SafeErrorText(err))
			}
			flusher.Flush()
			return

		case <-heartbeatTicker.C:
			// Send heartbeat to keep connection alive
			timestamp := time.Now().Unix()
			_, err := fmt.Fprintf(c.Writer, "event: heartbeat\ndata: {\"timestamp\":%d}\n\n", timestamp)
			if err != nil {
				fmt.Printf("Error sending heartbeat: %v\n", logger.SafeErrorText(err))
			} else {
				fmt.Printf("Heartbeat sent at %d\n", timestamp)
			}
			flusher.Flush()
		}
	}
}
