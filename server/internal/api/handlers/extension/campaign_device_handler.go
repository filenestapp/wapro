package extension

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// Requests of clients that know which device sends a campaign (§4.6 of the contract). They name their device. The other
// requests of the campaign routes come from older clients and get the answers that those clients know.

type campaignDeviceRequest struct {
	ownOnly                bool
	DeviceID               string          `json:"deviceId"`
	DeviceLabel            string          `json:"deviceLabel"`
	RunToken               string          `json:"runToken"`
	ExpectedControlVersion *uint           `json:"expectedControlVersion"`
	Adopt                  bool            `json:"adopt"`
	Force                  bool            `json:"force"`
	ScheduledAt            *string         `json:"scheduledAt"`
	ContactResults         json.RawMessage `json:"contactResults"`
	Status                 string          `json:"status"`
	FailureReason          string          `json:"failureReason"`
	EndedAt                *string         `json:"endedAt"`
}

func (r campaignDeviceRequest) device() services.CampaignDevice {
	return services.CampaignDevice{OwnOnly: r.ownOnly, ID: strings.TrimSpace(r.DeviceID), Label: strings.TrimSpace(r.DeviceLabel)}
}

func (r campaignDeviceRequest) report() services.CampaignRunReport {
	return services.CampaignRunReport{RunToken: r.RunToken, ContactResults: r.ContactResults}
}

// campaignFailure answers an error of the campaign service.
func (h *CampaignHandler) campaignFailure(c *gin.Context, err error) {
	var refusal *services.CampaignRefusal
	switch {
	case errors.As(err, &refusal):
		c.AbortWithStatusJSON(refusal.Status, gin.H{"code": refusal.Code, "message": refusal.Message, "data": refusal.State})
	case errors.Is(err, services.ErrUpgradeRequired):
		upgradeForCloudSync(c)
	case errors.Is(err, services.ErrCampaignInput), errors.Is(err, services.ErrCampaignResults):
		response.BadRequestError(c, err.Error())
	case errors.Is(err, services.ErrCampaignIDUsed):
		response.Error(c, http.StatusConflict, http.StatusConflict, "The campaign ID is already used")
	default:
		response.InternalServerError(c, h.t(c, "error.internal"), err)
	}
}

func upgradeForCloudSync(c *gin.Context) {
	c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
		"code":    "UPGRADE_REQUIRED",
		"feature": "cloud_sync",
		"message": "This feature requires a paid plan upgrade",
	})
}

type campaignAction func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error)

func (h *CampaignHandler) ownOnly(c *gin.Context, user *models.User) (bool, error) {
	if user.TenantID == 0 {
		return false, services.ErrUpgradeRequired
	}
	if h.billing == nil {
		return false, nil
	}
	err := h.billing.CheckUserFeature(c.Request.Context(), user, "cloud_sync")
	if errors.Is(err, services.ErrUpgradeRequired) {
		return true, nil
	}
	return false, err
}

func (h *CampaignHandler) act(c *gin.Context, checkPlan bool, action campaignAction) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	var req campaignDeviceRequest
	if checkPlan {
		ownOnly, err := h.ownOnly(c, user)
		if err != nil {
			h.campaignFailure(c, err)
			return
		}
		req.ownOnly = ownOnly
	}
	if err := c.ShouldBindBodyWithJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}
	state, err := action(user, strings.TrimSpace(c.Param("campaignId")), req)
	if err != nil {
		h.campaignFailure(c, err)
		return
	}
	response.Success(c, state)
}

func (h *CampaignHandler) Claim(c *gin.Context) {
	h.act(c, true, func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error) {
		if req.ExpectedControlVersion == nil {
			return nil, errControlVersion
		}
		return h.campaigns.Claim(c.Request.Context(), user, id, req.device(), req.RunToken, *req.ExpectedControlVersion)
	})
}

func (h *CampaignHandler) Resume(c *gin.Context) {
	h.act(c, true, func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error) {
		if req.ExpectedControlVersion == nil {
			return nil, errControlVersion
		}
		return h.campaigns.Resume(c.Request.Context(), user, id, req.device(), req.RunToken, req.Adopt, *req.ExpectedControlVersion)
	})
}

func (h *CampaignHandler) Progress(c *gin.Context) {
	h.act(c, true, func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error) {
		return h.campaigns.Progress(c.Request.Context(), user, id, req.device(), req.report())
	})
}

func (h *CampaignHandler) Release(c *gin.Context) {
	h.act(c, true, func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error) {
		endedAt, err := parseISOTime(req.EndedAt)
		if err != nil {
			return nil, errors.Join(services.ErrCampaignInput, err)
		}
		return h.campaigns.Release(c.Request.Context(), user, id, req.device(), services.CampaignRelease{
			CampaignRunReport: req.report(), Status: req.Status, FailureReason: req.FailureReason, EndedAt: endedAt,
		})
	})
}

var errControlVersion = errors.Join(services.ErrCampaignInput, errors.New("expectedControlVersion is required"))

func (h *CampaignHandler) Transfer(c *gin.Context) {
	h.act(c, false, func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error) {
		if req.ExpectedControlVersion == nil {
			return nil, errControlVersion
		}
		return h.campaigns.Transfer(c.Request.Context(), user, id, req.device(), *req.ExpectedControlVersion)
	})
}

// Cancel works on every plan for the device that is responsible for the campaign, and for another device only with
// Cloud Sync.
func (h *CampaignHandler) Cancel(c *gin.Context) {
	h.act(c, true, func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error) {
		if req.ExpectedControlVersion == nil {
			return nil, errControlVersion
		}
		return h.campaigns.Cancel(c.Request.Context(), user, id, req.device(), *req.ExpectedControlVersion, req.Adopt)
	})
}

func (h *CampaignHandler) RequestCancel(c *gin.Context) {
	h.act(c, false, func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error) {
		if req.ExpectedControlVersion == nil {
			return nil, errControlVersion
		}
		return h.campaigns.RequestCancel(c.Request.Context(), user, id, req.Force, *req.ExpectedControlVersion)
	})
}

func (h *CampaignHandler) listForDevice(c *gin.Context, user *models.User) {
	campaigns, now, err := h.campaigns.ListForDevice(c.Request.Context(), user, strings.TrimSpace(c.Query("status")))
	if err != nil {
		h.campaignFailure(c, err)
		return
	}
	response.Success(c, gin.H{"campaigns": campaigns, "serverTime": now.Format(time.RFC3339Nano)})
}

func (h *CampaignHandler) createForDevice(c *gin.Context, user *models.User, req campaignRequest) {
	// The results are read as they are. The older way leaves out what it cannot read, which moves the rows of a CSV.
	sent := req.ContactResults
	empty := sent == nil
	switch v := sent.(type) {
	case []any:
		empty = len(v) == 0
	case map[string]any:
		empty = len(v) == 0
	}
	if empty && len(req.ContactResultsMap) > 0 {
		sent = req.ContactResultsMap
	}
	results, err := json.Marshal(sent)
	if err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	req.ContactResults, req.ContactResultsMap = nil, nil
	dto, err := h.requestToDTO(req, nil)
	if err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	dto.ID = strings.TrimSpace(req.ID)
	// Device updates use controlVersion and progressVersion.
	dto.CreatedAt = req.CreatedAt
	dto.Version = 1
	dto.UpdatedAt = time.Now().UTC()
	dto.Source = "api"
	state, err := h.campaigns.CreateForDevice(c.Request.Context(), user, dto,
		services.CampaignDevice{ID: strings.TrimSpace(req.AssignedDeviceID), Label: strings.TrimSpace(req.AssignedDeviceLabel)},
		strings.TrimSpace(req.WhatsAppNumber), services.CampaignRunReport{RunToken: req.RunToken, ContactResults: results})
	if err != nil {
		h.campaignFailure(c, err)
		return
	}
	response.Success(c, state)
}

func (h *CampaignHandler) reschedule(c *gin.Context) {
	h.act(c, false, func(user *models.User, id string, req campaignDeviceRequest) (*services.CampaignState, error) {
		if req.ExpectedControlVersion == nil {
			return nil, errControlVersion
		}
		at, err := parseISOTime(req.ScheduledAt)
		if err != nil {
			return nil, errors.Join(services.ErrCampaignInput, err)
		}
		if at == nil {
			return nil, errors.Join(services.ErrCampaignInput, errors.New("scheduledAt is required"))
		}
		return h.campaigns.Reschedule(c.Request.Context(), user, id, req.device(), *req.ExpectedControlVersion, *at, req.Adopt)
	})
}
