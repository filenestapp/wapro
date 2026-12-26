package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// One device sends a campaign. Only it starts, continues and reports it. Another device of the same user and number can
// look at it, cancel it, or take it over while it has not started.

const (
	campaignScheduled = "scheduled"
	campaignRunning   = "running"
	campaignPaused    = "paused"
	campaignCompleted = "completed"
	campaignFailed    = "failed"
	campaignCancelled = "cancelled"

	scheduleMissed = "SCHEDULE_MISSED"
	// At this delay a scheduled campaign pauses before it can start.
	campaignMaxDelay = 3 * time.Hour

	maxCampaignID    = 191
	maxCampaignKey   = 64
	maxCampaignLabel = 191
	maxFailureReason = 1000
)

// ErrCampaignInput reports a request that is not valid.
var ErrCampaignInput = errors.New("invalid campaign request")

func campaignInput(message string) error { return fmt.Errorf("%w: %s", ErrCampaignInput, message) }

// CampaignRefusal is an answer with a code of the commercial contract (§3.2, §4.6).
type CampaignRefusal struct {
	Status  int
	Code    string
	Message string
	// State is the campaign as it is now, or nil if this seat must not see it or it is gone.
	State *CampaignState
}

func (r *CampaignRefusal) Error() string { return r.Code + ": " + r.Message }

func refuse(code, message string) *CampaignRefusal {
	return &CampaignRefusal{Status: http.StatusConflict, Code: code, Message: message}
}

func campaignDeleted() *CampaignRefusal {
	return &CampaignRefusal{Status: http.StatusGone, Code: "CAMPAIGN_DELETED", Message: "The campaign was deleted"}
}

func campaignNotFound() *CampaignRefusal {
	return &CampaignRefusal{Status: http.StatusNotFound, Code: "CAMPAIGN_NOT_FOUND", Message: "The cloud does not have this campaign"}
}

func campaignChanged() *CampaignRefusal {
	return refuse("CAMPAIGN_CHANGED", "The campaign has changed meanwhile")
}

func campaignAlreadyRunning() *CampaignRefusal {
	return refuse("CAMPAIGN_ALREADY_RUNNING", "The campaign is already being sent")
}

func notAssignedDevice() *CampaignRefusal {
	return refuse("NOT_ASSIGNED_DEVICE", "Another device or number is responsible for the campaign")
}

func legacyCampaign() *CampaignRefusal {
	return refuse("LEGACY_CAMPAIGN_UNSUPPORTED", "Only the device that has this older campaign can do this")
}

func campaignCancelRequested() *CampaignRefusal {
	return refuse("CANCEL_REQUESTED", "Cancellation was requested")
}

// CampaignState is what a device needs to know after each request, without the recipients and their results.
type CampaignState struct {
	ID                  string     `json:"id"`
	Status              string     `json:"status"`
	ScheduledAt         *time.Time `json:"scheduledAt"`
	FailureReason       string     `json:"failureReason"`
	AssignedDeviceID    string     `json:"assignedDeviceId"`
	AssignedDeviceLabel string     `json:"assignedDeviceLabel"`
	ControlVersion      uint       `json:"controlVersion"`
	ProgressVersion     uint       `json:"progressVersion"`
	SuccessCount        int        `json:"successCount"`
	FailedCount         int        `json:"failedCount"`
	CancelRequestedAt   *time.Time `json:"cancelRequestedAt"`
	ForceCancelled      bool       `json:"forceCancelled"`
	// CancelRequested tells the device that sends the campaign to stop.
	CancelRequested bool `json:"cancelRequested"`
	// RunActive tells whether the run that the request names may send.
	RunActive  bool      `json:"runActive"`
	ServerTime time.Time `json:"serverTime"`
}

// CampaignDevice is the device that sends a request, as it names itself.
type CampaignDevice struct {
	ID, Label string
	OwnOnly   bool
}

func (d CampaignDevice) check() error {
	if d.ID == "" || len(d.ID) > maxCampaignKey {
		return campaignInput("deviceId is required and has at most 64 bytes")
	}
	if utf8.RuneCountInString(d.Label) > maxCampaignLabel {
		return campaignInput("the name of the device has at most 191 characters")
	}
	return nil
}

func checkCampaignDates(dates ...*time.Time) error {
	for _, date := range dates {
		if date == nil {
			continue
		}
		utc := date.UTC().Round(time.Millisecond)
		if utc.Year() < 1000 || utc.Year() > 9999 {
			return campaignInput("date is outside the campaign date range")
		}
	}
	return nil
}

func checkRunToken(token string) error {
	if strings.TrimSpace(token) == "" || len(token) > maxCampaignKey {
		return campaignInput("runToken is required and has at most 64 bytes")
	}
	return nil
}

// CampaignRunReport is what the device that sends a campaign knows about it.
type CampaignRunReport struct {
	RunToken       string
	ContactResults json.RawMessage
}

// CampaignRelease ends a run. EndedAt is the time on the device, because the report can arrive much later.
type CampaignRelease struct {
	CampaignRunReport
	Status        string
	FailureReason string
	EndedAt       *time.Time
}

func (s *cloudCampaignService) state(row *models.CloudCampaign, token string) *CampaignState {
	running := row.Status == campaignRunning
	return &CampaignState{
		ID: row.CampaignID, Status: row.Status, ScheduledAt: row.ScheduledAt, FailureReason: row.FailureReason,
		AssignedDeviceID: row.AssignedDeviceID, AssignedDeviceLabel: row.AssignedDeviceLabel,
		ControlVersion: row.ControlVersion, ProgressVersion: row.ProgressVersion,
		SuccessCount: row.SuccessCount, FailedCount: row.FailedCount,
		CancelRequestedAt: row.CancelRequestedAt, ForceCancelled: row.ForceCancelled,
		CancelRequested: row.Status == campaignCancelled || (running && row.CancelRequestedAt != nil),
		RunActive:       running && row.CancelRequestedAt == nil && token != "" && row.ActiveRunToken == token,
		ServerTime:      s.now().UTC(),
	}
}

// legacyNumber reports whether the campaign belongs to the number of the seat now. An administrator can give a seat another
// number. Older clients did not always store one.
func legacyNumber(row *models.CloudCampaign, user *models.User) bool {
	return row.WhatsAppNumber == user.ExternalID || (row.WhatsAppNumber == "" && row.AssignedDeviceID == "")
}

// control runs `act` on the locked record. `act` tells whether it changed the record, also when it refuses the request.
func (s *cloudCampaignService) control(ctx context.Context, user *models.User, id string, device CampaignDevice, token string,
	act func(row *models.CloudCampaign) (changed bool, refusal error)) (*CampaignState, error) {
	if !repositories.HasWhatsAppNumber(user) {
		return nil, notAssignedDevice()
	}
	var refusal error
	hidden := false
	row, err := s.repo.Change(ctx, user.TenantID, user.ID, id, func(row *models.CloudCampaign) bool {
		switch {
		case row.WhatsAppNumber != user.ExternalID:
			hidden, refusal = true, notAssignedDevice()
			return false
		case device.OwnOnly && row.AssignedDeviceID != "" && row.AssignedDeviceID != device.ID:
			refusal = ErrUpgradeRequired
			return false
		case row.IsDeleted:
			hidden, refusal = true, campaignDeleted()
			return false
		}
		changed := false
		changed, refusal = act(row)
		return changed
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, campaignNotFound()
	}
	if err != nil {
		return nil, fmt.Errorf("failed to change campaign: %w", err)
	}
	if refusal == nil {
		if device.ID != row.AssignedDeviceID {
			token = ""
		}
		return s.state(row, token), nil
	}
	var answer *CampaignRefusal
	if errors.As(refusal, &answer) && !hidden {
		answer.State = s.state(row, "")
	}
	return nil, refusal
}

// assign makes the device responsible for a campaign of an older client, which then cannot change it any more.
func assign(row *models.CloudCampaign, user *models.User, device CampaignDevice) {
	row.AssignedDeviceID, row.AssignedDeviceLabel = device.ID, device.Label
	row.WhatsAppNumber = user.ExternalID
}

func checkAssigned(row *models.CloudCampaign, device CampaignDevice) error {
	switch row.AssignedDeviceID {
	case device.ID:
		return nil
	case "":
		return legacyCampaign()
	default:
		return notAssignedDevice()
	}
}

// checkHolder also lets the device that has a campaign of an older client take it, if it says so.
func checkHolder(row *models.CloudCampaign, device CampaignDevice, adopt bool) error {
	if row.AssignedDeviceID == "" && adopt {
		return nil
	}
	return checkAssigned(row, device)
}

func setStatus(row *models.CloudCampaign, status string) {
	row.Status = status
	row.ControlVersion++
}

func hasStarted(row *models.CloudCampaign) bool {
	results, err := decodeCampaignResults(row.ContactResults)
	return err != nil || results.started() || row.SuccessCount > 0 || row.FailedCount > 0
}

func (s *cloudCampaignService) start(row *models.CloudCampaign, token string) {
	now := s.now().UTC()
	setStatus(row, campaignRunning)
	row.ActiveRunToken = token
	row.ResumedAt = &now
	row.FailureReason = ""
}

func (s *cloudCampaignService) missed(row *models.CloudCampaign) bool {
	return row.ScheduledAt != nil && s.now().Sub(*row.ScheduledAt) >= campaignMaxDelay
}

func (s *cloudCampaignService) miss(row *models.CloudCampaign) error {
	now := s.now().UTC()
	setStatus(row, campaignPaused)
	row.PausedAt = &now
	row.FailureReason = scheduleMissed
	return missedSchedule()
}

func missedSchedule() error {
	return refuse(scheduleMissed, "The time of the campaign passed at least 3 hours ago")
}

// A successful start advances the version once, and a cancellation request advances it once more.
func matchesRunVersion(row *models.CloudCampaign, version uint) bool {
	if version >= row.ControlVersion {
		return version == row.ControlVersion
	}
	delta := row.ControlVersion - version
	return delta == 1 || (delta == 2 && row.CancelRequestedAt != nil)
}

func (s *cloudCampaignService) Claim(ctx context.Context, user *models.User, id string, device CampaignDevice, token string, version uint) (*CampaignState, error) {
	if err := errors.Join(device.check(), checkRunToken(token)); err != nil {
		return nil, err
	}
	return s.control(ctx, user, id, device, token, func(row *models.CloudCampaign) (bool, error) {
		if err := checkAssigned(row, device); err != nil {
			return false, err
		}
		if row.Status == campaignRunning {
			switch {
			case row.ActiveRunToken != token:
				return false, campaignAlreadyRunning()
			case row.ScheduledAt == nil || version == 0 || !matchesRunVersion(row, version):
				return false, campaignChanged()
			case row.CancelRequestedAt != nil:
				return false, campaignCancelRequested()
			case s.missed(row):
				return false, missedSchedule()
			default:
				return false, nil
			}
		}
		switch {
		case row.Status != campaignScheduled || row.ControlVersion != version:
			return false, campaignChanged()
		case row.ScheduledAt == nil || row.ScheduledAt.After(s.now()):
			return false, refuse("NOT_DUE_YET", "The time of the campaign has not come yet")
		case s.missed(row):
			return true, s.miss(row)
		}
		s.start(row, token)
		return true, nil
	})
}

func (s *cloudCampaignService) Resume(ctx context.Context, user *models.User, id string, device CampaignDevice, token string, adopt bool, version uint) (*CampaignState, error) {
	if err := errors.Join(device.check(), checkRunToken(token)); err != nil {
		return nil, err
	}
	return s.control(ctx, user, id, device, token, func(row *models.CloudCampaign) (bool, error) {
		running := row.Status == campaignRunning
		retry := running && row.ActiveRunToken == token
		if row.ControlVersion != version && !(retry && matchesRunVersion(row, version)) {
			return false, campaignChanged()
		}
		if err := checkHolder(row, device, adopt); err != nil {
			return false, err
		}
		switch {
		case running && row.CancelRequestedAt != nil:
			return false, campaignCancelRequested()
		case retry:
			return false, nil
		case row.ActiveRunToken == token:
			// A late repetition of a run that has ended.
			return false, campaignChanged()
		case row.Status == campaignScheduled && s.missed(row):
			if row.AssignedDeviceID == "" {
				assign(row, user, device)
			}
			return true, s.miss(row)
		case !running && row.Status != campaignPaused && row.Status != campaignScheduled:
			return false, campaignChanged()
		}
		if row.AssignedDeviceID == "" {
			assign(row, user, device)
		}
		s.start(row, token)
		return true, nil
	})
}

// addResults adds what the device reports. The server counts itself.
func addResults(row *models.CloudCampaign, reported campaignResults) (bool, error) {
	if reported.empty() {
		return false, nil
	}
	stored, err := decodeCampaignResults(row.ContactResults)
	if err != nil {
		return false, errors.New("cannot read stored campaign results")
	}
	before, err := stored.encode()
	if err != nil {
		return false, err
	}
	merged, err := mergeCampaignResults(stored, reported)
	if err != nil {
		return false, err
	}
	after, err := merged.encode()
	if err != nil {
		return false, err
	}
	if len(after) > maxMergedCampaignResultsBytes {
		return false, ErrCampaignResults
	}
	success, failed := merged.count()
	if bytes.Equal(before, after) && success == row.SuccessCount && failed == row.FailedCount {
		return false, nil
	}
	row.ContactResults = after
	row.SuccessCount, row.FailedCount = success, failed
	row.ProgressVersion++
	return true, nil
}

func (s *cloudCampaignService) Progress(ctx context.Context, user *models.User, id string, device CampaignDevice, report CampaignRunReport) (*CampaignState, error) {
	return s.report(ctx, user, id, device, report, nil)
}

func (s *cloudCampaignService) Release(ctx context.Context, user *models.User, id string, device CampaignDevice, release CampaignRelease) (*CampaignState, error) {
	if err := checkCampaignDates(release.EndedAt); err != nil {
		return nil, err
	}
	if !slices.Contains([]string{campaignPaused, campaignCompleted, campaignFailed, campaignCancelled}, release.Status) {
		return nil, campaignInput("status must be paused, completed, failed or cancelled")
	}
	return s.report(ctx, user, id, device, release.CampaignRunReport, func(row *models.CloudCampaign) {
		ended := s.now().UTC()
		if release.EndedAt != nil && release.EndedAt.Before(ended) {
			ended = release.EndedAt.UTC()
		}
		status := release.Status
		// Nobody continues a campaign that the user has cancelled.
		if row.CancelRequestedAt != nil && status != campaignCompleted {
			status = campaignCancelled
		}
		setStatus(row, status)
		row.FailureReason = ""
		switch status {
		case campaignPaused:
			row.PausedAt = &ended
		case campaignFailed:
			row.FailedAt = &ended
		case campaignCompleted:
			row.CompletedAt = &ended
		}
		if status == campaignPaused || status == campaignFailed {
			reason := []rune(strings.TrimSpace(release.FailureReason))
			row.FailureReason = string(reason[:min(len(reason), maxFailureReason)])
		}
	})
}

// report stores results, also those of an older run or of a campaign that has ended: the messages were sent. Only the
// newest run of a running campaign ends it.
func (s *cloudCampaignService) report(ctx context.Context, user *models.User, id string, device CampaignDevice,
	report CampaignRunReport, end func(*models.CloudCampaign)) (*CampaignState, error) {
	if err := errors.Join(device.check(), checkRunToken(report.RunToken)); err != nil {
		return nil, err
	}
	results, err := parseCampaignResults(report.ContactResults)
	if err != nil {
		return nil, err
	}
	return s.control(ctx, user, id, device, report.RunToken, func(row *models.CloudCampaign) (bool, error) {
		if err := checkAssigned(row, device); err != nil {
			return false, err
		}
		if row.ActiveRunToken == "" {
			return false, campaignChanged()
		}
		changed, err := addResults(row, results)
		if err != nil {
			return false, err
		}
		if end != nil && row.Status == campaignRunning && row.ActiveRunToken == report.RunToken {
			end(row)
			changed = true
		}
		return changed, nil
	})
}

// Reschedule changes the time of a campaign that has not started, also of one that was paused before that.
func (s *cloudCampaignService) Reschedule(ctx context.Context, user *models.User, id string, device CampaignDevice, version uint, at time.Time, adopt bool) (*CampaignState, error) {
	if err := checkCampaignDates(&at); err != nil {
		return nil, err
	}
	if err := device.check(); err != nil {
		return nil, err
	}
	return s.control(ctx, user, id, device, "", func(row *models.CloudCampaign) (bool, error) {
		if err := checkHolder(row, device, adopt); err != nil {
			return false, err
		}
		waits := (row.Status == campaignScheduled || row.Status == campaignPaused && row.ScheduledAt != nil) &&
			row.ActiveRunToken == "" && !hasStarted(row)
		switch {
		case row.Status == campaignRunning:
			return false, campaignAlreadyRunning()
		case !waits || row.ControlVersion != version:
			return false, campaignChanged()
		}
		if row.AssignedDeviceID == "" {
			assign(row, user, device)
		} else if row.Status == campaignScheduled && row.ScheduledAt != nil && row.ScheduledAt.Equal(at) {
			return false, nil
		}
		at = at.UTC()
		setStatus(row, campaignScheduled)
		row.ScheduledAt = &at
		row.PausedAt = nil
		row.FailureReason = ""
		return true, nil
	})
}

func (s *cloudCampaignService) Transfer(ctx context.Context, user *models.User, id string, device CampaignDevice, version uint) (*CampaignState, error) {
	if err := device.check(); err != nil {
		return nil, err
	}
	return s.control(ctx, user, id, device, "", func(row *models.CloudCampaign) (bool, error) {
		lacksFile := func(media CampaignMediaItem) bool { return media.Data == "" }
		switch {
		case row.AssignedDeviceID == "":
			return false, legacyCampaign()
		case row.AssignedDeviceID == device.ID:
			return false, nil
		case row.Status == campaignRunning:
			return false, campaignAlreadyRunning()
		case row.Status != campaignScheduled || row.ControlVersion != version || hasStarted(row):
			return false, campaignChanged()
		case slices.ContainsFunc(decodeMediaItems(row.MessageMedia), lacksFile):
			return false, campaignInput("a file of the campaign is only on the device that is responsible for it")
		}
		assign(row, user, device)
		row.ControlVersion++
		return true, nil
	})
}

// Cancel ends a scheduled or paused campaign.
func (s *cloudCampaignService) Cancel(ctx context.Context, user *models.User, id string, device CampaignDevice, version uint, adopt bool) (*CampaignState, error) {
	if err := device.check(); err != nil {
		return nil, err
	}
	return s.control(ctx, user, id, device, "", func(row *models.CloudCampaign) (bool, error) {
		adopts := row.AssignedDeviceID == "" && adopt
		switch {
		case row.Status == campaignCancelled:
			return false, nil
		case row.AssignedDeviceID == "" && !adopt:
			return false, legacyCampaign()
		case row.Status == campaignRunning:
			return false, campaignAlreadyRunning()
		case (row.Status != campaignScheduled && row.Status != campaignPaused) || row.ControlVersion != version:
			return false, campaignChanged()
		}
		if adopts {
			assign(row, user, device)
		}
		setStatus(row, campaignCancelled)
		row.FailureReason = ""
		return true, nil
	})
}

// RequestCancel asks the device that sends the campaign to stop. With force the campaign ends without its answer.
func (s *cloudCampaignService) RequestCancel(ctx context.Context, user *models.User, id string, force bool, version uint) (*CampaignState, error) {
	return s.control(ctx, user, id, CampaignDevice{}, "", func(row *models.CloudCampaign) (bool, error) {
		switch {
		case row.Status == campaignCancelled:
			return false, nil
		case row.AssignedDeviceID == "":
			return false, legacyCampaign()
		case row.Status != campaignRunning:
			return false, campaignChanged()
		case row.CancelRequestedAt != nil && !force:
			return false, nil
		case row.ControlVersion != version:
			return false, campaignChanged()
		}
		if row.CancelRequestedAt == nil {
			now := s.now().UTC()
			row.CancelRequestedAt = &now
		}
		if force {
			row.Status, row.ForceCancelled = campaignCancelled, true
		}
		row.ControlVersion++
		return true, nil
	})
}

// CreateForDevice stores a campaign that the device sends. Repeating it changes nothing and answers the state of now.
// Only the device that has a campaign of an older client sends it here, so that one gets the device.
func (s *cloudCampaignService) CreateForDevice(ctx context.Context, user *models.User, dto CloudCampaignDTO, device CampaignDevice,
	number string, report CampaignRunReport) (*CampaignState, error) {
	if !repositories.HasWhatsAppNumber(user) || number != user.ExternalID {
		return nil, notAssignedDevice()
	}
	if err := device.check(); err != nil {
		return nil, err
	}
	switch {
	case dto.ID == "" || len(dto.ID) > maxCampaignID:
		return nil, campaignInput("id is required and has at most 191 bytes")
	case !slices.Contains([]string{campaignScheduled, campaignRunning, campaignPaused}, dto.Status):
		return nil, campaignInput("status must be scheduled, running or paused")
	case dto.Status == campaignScheduled && dto.ScheduledAt == nil:
		return nil, campaignInput("scheduledAt is required")
	}
	if dto.Status == campaignRunning {
		if err := checkRunToken(report.RunToken); err != nil {
			return nil, err
		}
	} else if report.RunToken != "" {
		return nil, campaignInput("only a running campaign has a runToken")
	}
	results, err := parseCampaignResults(report.ContactResults)
	if err != nil {
		return nil, err
	}
	if results.indexed {
		return nil, ErrCampaignResults
	}
	if dto.Status == campaignScheduled && results.started() {
		return nil, campaignInput("a scheduled campaign must have pending results")
	}

	dto.SuccessCount, dto.FailedCount = results.count()
	if dto.StoredResults, err = results.encode(); err != nil {
		return nil, err
	}
	record, err := s.dtoToModel(dto, user)
	if err != nil {
		return nil, err
	}
	assign(record, user, device)
	record.ActiveRunToken = report.RunToken
	record.ControlVersion = 1

	repeated := func() (*CampaignState, error) {
		return s.control(ctx, user, dto.ID, device, report.RunToken, func(row *models.CloudCampaign) (bool, error) {
			if row.AssignedDeviceID != "" {
				return false, nil
			}
			assign(row, user, device)
			if row.Status == campaignRunning {
				row.ActiveRunToken = report.RunToken
			}
			row.ControlVersion++
			return true, nil
		})
	}
	state, err := repeated()
	var refusal *CampaignRefusal
	if !errors.As(err, &refusal) || refusal.Code != "CAMPAIGN_NOT_FOUND" {
		return state, err
	}
	err = s.repo.Create(ctx, record)
	if repositories.IsDuplicateKey(err) {
		// The same request arrived twice at once, or another seat has the ID.
		state, err = repeated()
		if errors.As(err, &refusal) && refusal.Code == "CAMPAIGN_NOT_FOUND" {
			return nil, ErrCampaignIDUsed
		}
		return state, err
	}
	if err != nil {
		return nil, fmt.Errorf("failed to create campaign: %w", err)
	}
	return s.state(record, report.RunToken), nil
}

// ListForDevice leaves out the results of the recipients, which GetForDevice has.
func (s *cloudCampaignService) ListForDevice(ctx context.Context, user *models.User, status string) ([]CloudCampaignDTO, time.Time, error) {
	now := s.now().UTC()
	dtos := []CloudCampaignDTO{}
	if !repositories.HasWhatsAppNumber(user) {
		return nil, now, notAssignedDevice()
	}
	campaigns, err := s.repo.ListByNumber(ctx, user.TenantID, user.ID, user.ExternalID, status)
	if err != nil {
		return nil, now, fmt.Errorf("failed to list campaigns by number: %w", err)
	}
	for _, campaign := range campaigns {
		if campaign.WhatsAppNumber == user.ExternalID {
			dtos = append(dtos, s.modelToDTO(campaign))
		}
	}
	return dtos, now, nil
}

func (s *cloudCampaignService) GetForDevice(ctx context.Context, user *models.User, id string) (*CloudCampaignDTO, error) {
	var dto CloudCampaignDTO
	_, err := s.control(ctx, user, id, CampaignDevice{}, "", func(row *models.CloudCampaign) (bool, error) {
		dto = s.modelToDTO(row)
		return false, nil
	})
	if err != nil {
		return nil, err
	}
	return &dto, nil
}

// DeleteByUser also notes the deletion of a campaign that the cloud has not seen, because its creation can still
// arrive. An empty device ID denotes the legacy route.
func (s *cloudCampaignService) DeleteByUser(ctx context.Context, user *models.User, externalID string, device CampaignDevice, unstartedOnly bool) error {
	if user.TenantID == 0 {
		return ErrUpgradeRequired
	}
	if !repositories.HasWhatsAppNumber(user) {
		return notAssignedDevice()
	}
	if device.ID != "" || unstartedOnly {
		if err := device.check(); err != nil {
			return err
		}
	}
	if len(externalID) > maxCampaignID {
		return campaignInput("id has at most 191 bytes")
	}
	for attempt := 0; ; attempt++ {
		var refusal error
		_, err := s.repo.Change(ctx, user.TenantID, user.ID, externalID, func(row *models.CloudCampaign) bool {
			if !legacyNumber(row, user) || (device.ID != "" && row.WhatsAppNumber == "") {
				refusal = notAssignedDevice()
				return false
			}
			if device.OwnOnly && row.AssignedDeviceID != "" && row.AssignedDeviceID != device.ID {
				refusal = ErrUpgradeRequired
				return false
			}
			// Ordinary deletion also keeps the run history. Check it even on a tombstone.
			if unstartedOnly {
				var conflict *CampaignRefusal
				switch {
				case row.Status == campaignRunning:
					conflict = campaignAlreadyRunning()
				case row.ActiveRunToken != "" || row.ResumedAt != nil || row.Status == campaignCompleted || hasStarted(row):
					conflict = campaignChanged()
				}
				if conflict != nil {
					conflict.State = s.state(row, "")
					refusal = conflict
					return false
				}
			}
			if row.IsDeleted {
				return false
			}
			row.IsDeleted = true
			row.ControlVersion++
			return true
		})
		if err == nil {
			return refusal
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return fmt.Errorf("failed to delete campaign by user: %w", err)
		}
		// After the second try the ID belongs to another seat.
		if attempt > 0 {
			if unstartedOnly {
				return campaignChanged()
			}
			return nil
		}
		record, err := s.dtoToModel(CloudCampaignDTO{ID: externalID, ContactIDs: []string{}, Deleted: true, Source: "api"}, user)
		if err != nil {
			return err
		}
		if device.ID != "" {
			assign(record, user, device)
		}
		if err := s.repo.Create(ctx, record); err == nil || !repositories.IsDuplicateKey(err) {
			return err
		}
	}
}
