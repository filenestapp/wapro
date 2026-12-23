package extension

import (
	"context"
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/zoho"
	zohoService "github.com/wa-plus/wa-plus-extension/server/internal/services/zoho"
)

// ZohoHandler handles Zoho CRM integration using the Zoho SDK
type ZohoHandler struct {
	translator   *i18n.Manager
	zohoService *zohoService.Service
	AbstractHandler
}

// NewZohoHandler creates a new Zoho handler instance
func NewZohoHandler(translator *i18n.Manager, zohoService *zohoService.Service) *ZohoHandler {
	return &ZohoHandler{
		translator:     translator,
		zohoService:     zohoService,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

// ZohoSyncRequest represents the request payload for syncing data to Zoho
type ZohoSyncRequest struct {
	ContactInfo map[string]interface{} `json:"contactInfo"`
	CurrentInfo map[string]interface{} `json:"currentInfo"`
	// Contact is sent by a plugin's Sync button instead of ContactInfo.
	Contact *zohoChatSync `json:"contact"`
}

// SyncToZoho syncs contact and current info to Zoho CRM using SDK
func (h *ZohoHandler) SyncToZoho(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req ZohoSyncRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, fmt.Sprintf("Invalid request payload: %v", err))
		return
	}
	if req.ContactInfo == nil && req.Contact == nil {
		response.BadRequestError(c, "contactInfo or contact is required")
		return
	}

	// Get Zoho client (user-specific token required)
	if _, ok := zohoRegionOf(c); !ok {
		response.BadRequestError(c, h.t(c, "error.zoho.region"))
		return
	}
	client := h.getClient(c)
	if client == nil {
		response.BadRequestError(c, "X-Zoho-Auth-Token header is required")
		return
	}

	if req.Contact != nil {
		h.syncChatContact(c, client, *req.Contact)
		return
	}

	// Create contact from request data
	contact := h.buildContactFromRequest(req)

	// Use SDK to upsert contact
	contactService := zoho.NewContactService(client)
	result, err := contactService.Upsert(context.Background(), contact)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.zoho.syncFailed"), err)
		return
	}

	response.Success(c, gin.H{
		"success": true,
		"message": "Data synced to Zoho CRM successfully",
		"data":    result,
	})
}

// GetDealsByContact retrieves deals associated with a contact from Zoho CRM using SDK
func (h *ZohoHandler) GetDealsByContact(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	contactId := c.Query("contactId")
	if contactId == "" {
		response.BadRequestError(c, "contactId parameter is required")
		return
	}

	// Get Zoho client (user-specific token required)
	if _, ok := zohoRegionOf(c); !ok {
		response.BadRequestError(c, h.t(c, "error.zoho.region"))
		return
	}
	client := h.getClient(c)
	if client == nil {
		response.BadRequestError(c, "X-Zoho-Auth-Token header is required")
		return
	}

	// Use SDK to fetch deals
	dealService := zoho.NewDealService(client)
	deals, err := dealService.GetByContactID(context.Background(), contactId)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.zoho.fetchDealsFailed"), err)
		return
	}

	response.Success(c, gin.H{
		"success":   true,
		"contactId": contactId,
			"deals":     deals,
	})
}

// GetDealsByContactWithPagination retrieves deals with pagination support using SDK
func (h *ZohoHandler) GetDealsByContactWithPagination(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	contactId := c.Query("contactId")
	if contactId == "" {
		response.BadRequestError(c, "contactId parameter is required")
		return
	}

	// Pagination parameters
	page := getIntQuery(c, "page", 1)
	perPage := getIntQuery(c, "perPage", 20)

	// Get Zoho client (user-specific token required)
	if _, ok := zohoRegionOf(c); !ok {
		response.BadRequestError(c, h.t(c, "error.zoho.region"))
		return
	}
	client := h.getClient(c)
	if client == nil {
		response.BadRequestError(c, "X-Zoho-Auth-Token header is required")
		return
	}

	// Use SDK to fetch deals with pagination
	dealService := zoho.NewDealService(client)
	deals, info, err := dealService.GetByContactIDWithPagination(context.Background(), contactId, page, perPage)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.zoho.fetchDealsFailed"), err)
		return
	}

	responseData := gin.H{
		"success":   true,
		"contactId": contactId,
		"deals":     deals,
		"page":      page,
		"perPage":   perPage,
	}

	if info != nil {
		responseData["totalCount"] = info.Count
		if info.PerPage > 0 {
			responseData["totalPages"] = (info.Count + info.PerPage - 1) / info.PerPage
		}
		responseData["hasMore"] = info.MoreRecords
	}

	response.Success(c, responseData)
}

// getClient returns a Zoho client authenticated strictly with the caller's X-Zoho-Auth-Token.
func (h *ZohoHandler) getClient(c *gin.Context) *zoho.Client {
	authToken := strings.TrimSpace(c.GetHeader("X-Zoho-Auth-Token"))
	if authToken == "" {
		return nil
	}

	region, ok := zohoRegionOf(c)
	if !ok {
		return nil
	}
	config := &zoho.Config{
		BaseURL:    region.api,
		APIVersion: "v8",
		AuthToken:  authToken,
	}
	client, err := zoho.NewClient(config)
	if err != nil {
		return nil
	}
	return client
}

// buildContactFromRequest converts request data to Zoho Contact struct
func (h *ZohoHandler) buildContactFromRequest(req ZohoSyncRequest) *zoho.Contact {
	contact := &zoho.Contact{
		CustomFields: make(map[string]interface{}),
	}

	// Map contact info to Zoho fields
	if firstName, ok := req.ContactInfo["firstName"].(string); ok {
		contact.FirstName = firstName
	}
	if lastName, ok := req.ContactInfo["lastName"].(string); ok {
		contact.LastName = lastName
	}
	if email, ok := req.ContactInfo["email"].(string); ok {
		contact.Email = email
	}
	if phone, ok := req.ContactInfo["phone"].(string); ok {
		contact.Phone = phone
	}
	if mobile, ok := req.ContactInfo["mobile"].(string); ok {
		contact.Mobile = mobile
	}

	// Add remaining contact info fields as custom fields
	for key, value := range req.ContactInfo {
		switch key {
		case "firstName", "lastName", "email", "phone", "mobile":
			// Already handled above
		default:
			contact.CustomFields[key] = value
		}
	}

	// Add current info as custom fields or standard fields
	if req.CurrentInfo != nil {
		for key, value := range req.CurrentInfo {
			switch key {
			case "title":
				if title, ok := value.(string); ok {
					contact.Title = title
				}
			case "department":
				if dept, ok := value.(string); ok {
					contact.Department = dept
				}
			default:
				contact.CustomFields[key] = value
			}
		}
	}

	return contact
}
