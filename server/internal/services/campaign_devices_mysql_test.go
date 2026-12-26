package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type campaignFixture struct {
	*testing.T
	ctx     context.Context
	db      *gorm.DB
	service *cloudCampaignService
	user    *models.User
	clock   time.Time
}

var deviceA, deviceB = CampaignDevice{ID: "device-a", Label: "Chrome A"}, CampaignDevice{ID: "device-b", Label: "Chrome B"}
var freeA, freeB = CampaignDevice{ID: deviceA.ID, OwnOnly: true}, CampaignDevice{ID: deviceB.ID, OwnOnly: true}

func newCampaignFixture(t *testing.T) *campaignFixture {
	t.Helper()
	db := newSeatDatabase(t)
	createBaselineTables(t, db, "cloud_campaigns")
	if err := applyMigration(t, db, "20261226_001_campaign_devices_mysql.sql"); err != nil {
		t.Fatal(err)
	}
	tenant := models.Tenant{Code: "home", ExternalID: "home", IsActive: true}
	createCredentialFixtures(t, db, &tenant)
	user := models.User{TenantID: tenant.ID, ExternalID: "6580000001@c.us", Status: "active"}
	createCredentialFixtures(t, db, &user)
	f := &campaignFixture{T: t, ctx: context.Background(), db: db, user: &user, clock: time.Now().UTC().Truncate(time.Second)}
	f.service = &cloudCampaignService{repo: repositories.NewCloudCampaignRepository(db), now: func() time.Time { return f.clock }}
	return f
}

func (f *campaignFixture) create(id, status, token string, device CampaignDevice, in time.Duration, results string) (*CampaignState, error) {
	at := f.clock.Add(in)
	dto := CloudCampaignDTO{ID: id, Name: id, Status: status, ScheduledAt: &at, ContactIDs: []string{"a@c.us"}, Version: 1}
	if status == "running" {
		dto.ScheduledAt = nil
	}
	return f.service.CreateForDevice(f.ctx, f.user, dto, device, f.user.ExternalID, CampaignRunReport{RunToken: token, ContactResults: json.RawMessage(results)})
}

func (f *campaignFixture) ok(state *CampaignState, err error) *CampaignState {
	f.Helper()
	if err != nil {
		f.Fatal(err)
	}
	return state
}

// refused checks the code, and returns the state that came with it.
func (f *campaignFixture) refused(code string, state *CampaignState, err error) *CampaignState {
	f.Helper()
	var refusal *CampaignRefusal
	if state != nil || !errors.As(err, &refusal) || refusal.Code != code {
		f.Fatalf("got %+v, %v, want %s", state, err, code)
	}
	return refusal.State
}

func (f *campaignFixture) stored(id string) models.CloudCampaign {
	f.Helper()
	var row models.CloudCampaign
	if err := f.db.Where("campaign_id = ?", id).Take(&row).Error; err != nil {
		f.Fatal(err)
	}
	return row
}

func (f *campaignFixture) old(id, status string, scheduled bool) {
	f.Helper()
	at := f.clock.Add(time.Hour)
	dto := CloudCampaignDTO{ID: id, Name: id, Status: status, Version: 1}
	if scheduled {
		dto.ScheduledAt = &at
	}
	if result, err := f.service.PushByUser(f.ctx, f.user, []CloudCampaignUpsert{dto}); err != nil || result[id] != "ok" {
		f.Fatal(result, err)
	}
}

func report(token, results string) CampaignRunReport {
	return CampaignRunReport{RunToken: token, ContactResults: json.RawMessage(results)}
}

const (
	waitingResult = `{"a@c_$_us":[{"contactId":"a@c.us","status":"pending"}]}`
	sentResult    = `{"a@c_$_us":[{"contactId":"a@c.us","status":"success","messageId":"m"}]}`
)

func TestCampaignClaimMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("one", "scheduled", "", deviceA, time.Hour, waitingResult))
	f.refused("NOT_DUE_YET", nil, second(f.service.Claim(f.ctx, f.user, "one", deviceA, "r1", 1)))
	f.clock = f.clock.Add(time.Hour)
	f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.service.Claim(f.ctx, f.user, "one", deviceB, "r1", 1)))

	// Two tabs of the device ask at the same time.
	var wait sync.WaitGroup
	states, errs := make([]*CampaignState, 8), make([]error, 8)
	for i := range states {
		wait.Add(1)
		go func() {
			defer wait.Done()
			states[i], errs[i] = f.service.Claim(f.ctx, f.user, "one", deviceA, "run-"+string(rune('a'+i)), 1)
		}()
	}
	wait.Wait()
	winner := ""
	for i, err := range errs {
		if err == nil {
			if winner != "" || !states[i].RunActive {
				t.Fatal("two runs may send")
			}
			winner = "run-" + string(rune('a'+i))
		} else {
			f.refused("CAMPAIGN_ALREADY_RUNNING", nil, err)
		}
	}
	if winner == "" {
		t.Fatal("no run may send")
	}

	// The answer was lost. Asking again gives the same permission and changes nothing.
	version := f.stored("one").ControlVersion
	if state := f.ok(f.service.Claim(f.ctx, f.user, "one", deviceA, winner, 1)); !state.RunActive || state.ControlVersion != version {
		t.Fatalf("%+v", state)
	}
	f.refused("CAMPAIGN_ALREADY_RUNNING", nil, second(f.service.Transfer(f.ctx, f.user, "one", deviceB, version)))
	f.refused("CAMPAIGN_ALREADY_RUNNING", nil, second(f.service.Cancel(f.ctx, f.user, "one", deviceB, version, false)))

	// Not when somebody cancelled it in between.
	f.ok(f.service.RequestCancel(f.ctx, f.user, "one", false, 2))
	if state := f.refused("CANCEL_REQUESTED", nil, second(f.service.Claim(f.ctx, f.user, "one", deviceA, winner, 1))); state.Status != "running" || !state.CancelRequested || state.RunActive || state.ForceCancelled {
		t.Fatalf("%+v", state)
	}
	if row := f.stored("one"); row.Status != "running" || row.ControlVersion != 3 {
		t.Fatal("request changed the active run")
	}
	f.ok(f.service.Release(f.ctx, f.user, "one", deviceA, CampaignRelease{CampaignRunReport: report(winner, ""), Status: "cancelled"}))
	if f.stored("one").Status != "cancelled" {
		t.Fatal("the cancellation was not stored")
	}
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Claim(f.ctx, f.user, "one", deviceA, winner, 1)))
	f.refused("CAMPAIGN_NOT_FOUND", nil, second(f.service.Claim(f.ctx, f.user, "unknown", deviceA, "r", 1)))
}

func second(state *CampaignState, err error) error {
	if state != nil {
		return errors.New("the request was accepted")
	}
	return err
}

func TestCampaignMissedMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("late", "scheduled", "", deviceA, 0, waitingResult))
	f.ok(f.create("retry", "scheduled", "", deviceA, 0, waitingResult))
	f.ok(f.create("sending", "scheduled", "", deviceA, 0, waitingResult))
	f.clock = f.clock.Add(3*time.Hour - time.Second)
	f.ok(f.service.Claim(f.ctx, f.user, "retry", deviceA, "r", 1))
	f.ok(f.service.Claim(f.ctx, f.user, "sending", deviceA, "r", 1))
	f.ok(f.service.Progress(f.ctx, f.user, "sending", deviceA, report("r", sentResult)))
	f.clock = f.clock.Add(time.Second)
	for _, id := range []string{"late", "retry"} {
		state := f.refused("SCHEDULE_MISSED", nil, second(f.service.Claim(f.ctx, f.user, id, deviceA, "r", 1)))
		if id == "retry" {
			if state.Status != "running" || state.ControlVersion != 2 || state.RunActive || f.stored(id).Status != "running" {
				t.Fatal("the granted run changed after a late retry")
			}
			f.refused("CAMPAIGN_ALREADY_RUNNING", nil, second(f.service.Cancel(f.ctx, f.user, id, deviceB, 2, false)))
			state = f.ok(f.service.Release(f.ctx, f.user, id, deviceA, CampaignRelease{CampaignRunReport: report("r", ""), Status: "paused", FailureReason: "SCHEDULE_MISSED"}))
		}
		if row := f.stored(id); state.Status != "paused" || row.Status != "paused" || row.FailureReason != "SCHEDULE_MISSED" {
			t.Fatalf("%s: %+v", id, row)
		}
		// It waits for a new time, or for the person to start it now.
		f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Reschedule(f.ctx, f.user, id, deviceA, state.ControlVersion-1, f.clock, false)))
		if id == "retry" {
			f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Reschedule(f.ctx, f.user, id, deviceA, state.ControlVersion, f.clock.Add(time.Minute), false)))
			f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Transfer(f.ctx, f.user, id, deviceB, state.ControlVersion)))
			f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.service.Resume(f.ctx, f.user, id, deviceB, "next", false, state.ControlVersion)))
			if resumed := f.ok(f.service.Resume(f.ctx, f.user, id, deviceA, "next", false, state.ControlVersion)); !resumed.RunActive {
				t.Fatal("resume after missed retry")
			}
			continue
		}
		again := f.ok(f.service.Reschedule(f.ctx, f.user, id, deviceA, state.ControlVersion, f.clock.Add(time.Minute), false))
		if row := f.stored(id); again.Status != "scheduled" || again.FailureReason != "" || row.PausedAt != nil {
			t.Fatalf("%s: %+v", id, again)
		}
	}
	// A run that has sent something goes on.
	state := f.refused("SCHEDULE_MISSED", nil, second(f.service.Claim(f.ctx, f.user, "sending", deviceA, "r", 1)))
	if state.Status != "running" || state.SuccessCount != 1 || state.ControlVersion != 2 || state.RunActive {
		t.Fatal("unexpected late reply")
	}
	if done := f.ok(f.service.Release(f.ctx, f.user, "sending", deviceA, CampaignRelease{CampaignRunReport: report("r", ""), Status: "completed"})); done.Status != "completed" {
		t.Fatal("sender could not finish")
	}
	// The person can start a scheduled campaign now.
	if state := f.ok(f.service.Resume(f.ctx, f.user, "late", deviceA, "now", false, 3)); state.Status != "running" || !state.RunActive {
		t.Fatalf("%+v", state)
	}
	f.refused("CAMPAIGN_ALREADY_RUNNING", nil, second(f.service.Reschedule(f.ctx, f.user, "late", deviceA, 9, f.clock, false)))
	f.ok(f.service.Release(f.ctx, f.user, "late", deviceA, CampaignRelease{CampaignRunReport: report("now", sentResult), Status: "paused"}))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Reschedule(f.ctx, f.user, "late", deviceA, f.stored("late").ControlVersion, f.clock, false)))
}

func TestCampaignRunMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	// Sending starts at once, and the creation is repeated until the cloud has it.
	first := f.ok(f.create("run", "running", "r1", deviceA, 0, waitingResult))
	if !first.RunActive || first.ControlVersion != 1 {
		t.Fatalf("%+v", first)
	}
	if state := f.ok(f.create("run", "running", "r1", deviceA, 0, sentResult)); !state.RunActive || state.SuccessCount != 0 || state.ControlVersion != 1 {
		t.Fatalf("a repeated creation changed the campaign: %+v", state)
	}
	if state := f.ok(f.create("run", "running", "r0", deviceB, 0, "")); state.RunActive || state.AssignedDeviceID != deviceA.ID {
		t.Fatalf("%+v", state)
	}

	state := f.ok(f.service.Progress(f.ctx, f.user, "run", deviceA, report("r1", sentResult)))
	if state.SuccessCount != 1 || state.ProgressVersion != 1 || state.ControlVersion != 1 || state.CancelRequested {
		t.Fatalf("%+v", state)
	}
	state = f.ok(f.service.Progress(f.ctx, f.user, "run", deviceA, report("r1", waitingResult)))
	if state.SuccessCount != 1 || state.ProgressVersion != 1 {
		t.Fatalf("a sent message waits again: %+v", state)
	}
	f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.service.Progress(f.ctx, f.user, "run", deviceB, report("r1", sentResult))))
	f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.service.Resume(f.ctx, f.user, "run", deviceB, "r2", true, 1)))

	// The page was loaded again while the cloud still shows it running.
	state = f.ok(f.service.Resume(f.ctx, f.user, "run", deviceA, "r2", false, 1))
	if !state.RunActive {
		t.Fatalf("%+v", state)
	}
	version := state.ControlVersion
	// The report of the older run arrives late.
	state = f.ok(f.service.Release(f.ctx, f.user, "run", deviceA, CampaignRelease{CampaignRunReport: report("r1", ""), Status: "paused"}))
	if state.Status != "running" || state.RunActive || state.ControlVersion != version {
		t.Fatalf("%+v", state)
	}
	ended := f.clock.Add(-time.Minute)
	state = f.ok(f.service.Release(f.ctx, f.user, "run", deviceA, CampaignRelease{CampaignRunReport: report("r2", ""), Status: "paused", FailureReason: "DEVICE_OFFLINE", EndedAt: &ended}))
	if row := f.stored("run"); state.Status != "paused" || state.FailureReason != "DEVICE_OFFLINE" || !row.PausedAt.Equal(ended) {
		t.Fatalf("%+v", row)
	}
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Resume(f.ctx, f.user, "run", deviceA, "r2", false, 3)))
	f.ok(f.service.Resume(f.ctx, f.user, "run", deviceA, "r3", false, 3))
	// Repeated after a lost answer.
	f.ok(f.service.Resume(f.ctx, f.user, "run", deviceA, "r3", false, 3))
	f.ok(f.service.Release(f.ctx, f.user, "run", deviceA, CampaignRelease{CampaignRunReport: report("r3", ""), Status: "completed"}))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Resume(f.ctx, f.user, "run", deviceA, "r4", false, 5)))
	state = f.ok(f.service.Release(f.ctx, f.user, "run", deviceA, CampaignRelease{CampaignRunReport: report("r3", ""), Status: "paused"}))
	if state.Status != "completed" {
		t.Fatalf("%+v", state)
	}
	if row := f.stored("run"); row.Version != 1 {
		t.Fatalf("the version of older clients changed to %d", row.Version)
	}
}

func TestCampaignCancelMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	for _, id := range []string{"asked", "forced", "resumed", "completed"} {
		f.ok(f.create(id, "running", "r", deviceA, 0, waitingResult))
		state := f.ok(f.service.RequestCancel(f.ctx, f.user, id, false, 1))
		again := f.ok(f.service.RequestCancel(f.ctx, f.user, id, false, 1))
		if state.Status != "running" || !state.CancelRequested || again.ControlVersion != state.ControlVersion {
			t.Fatalf("%+v %+v", state, again)
		}
		if state := f.ok(f.service.Progress(f.ctx, f.user, id, deviceA, report("r", ""))); !state.CancelRequested || state.RunActive {
			t.Fatalf("%+v", state)
		}
	}
	release := func(id, status string) *CampaignState {
		return f.ok(f.service.Release(f.ctx, f.user, id, deviceA, CampaignRelease{CampaignRunReport: report("r", sentResult), Status: status, FailureReason: "x"}))
	}
	if state := release("asked", "paused"); state.Status != "cancelled" || state.ForceCancelled || state.FailureReason != "" || state.SuccessCount != 1 {
		t.Fatalf("%+v", state)
	}
	if state := release("completed", "completed"); state.Status != "completed" {
		t.Fatalf("%+v", state)
	}
	if state := f.refused("CANCEL_REQUESTED", nil, second(f.service.Resume(f.ctx, f.user, "resumed", deviceA, "r2", false, 2))); state.Status != "running" || !state.CancelRequested || state.ControlVersion != 2 {
		t.Fatalf("%+v", state)
	}
	if state := release("resumed", "failed"); state.Status != "cancelled" {
		t.Fatal(state)
	}
	if state := f.ok(f.service.RequestCancel(f.ctx, f.user, "forced", true, 2)); state.Status != "cancelled" || !state.ForceCancelled {
		t.Fatalf("%+v", state)
	}
	// The device comes back: it has to stop, and what it sent counts.
	if state := f.ok(f.service.Progress(f.ctx, f.user, "forced", deviceA, report("r", sentResult))); !state.CancelRequested || state.Status != "cancelled" || state.SuccessCount != 1 {
		t.Fatalf("%+v", state)
	}
	if state := release("forced", "completed"); state.Status != "cancelled" || !state.ForceCancelled {
		t.Fatalf("%+v", state)
	}

	f.ok(f.create("waits", "scheduled", "", deviceA, time.Hour, waitingResult))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.RequestCancel(f.ctx, f.user, "waits", false, 1)))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Cancel(f.ctx, f.user, "waits", deviceB, 7, false)))
	if _, err := f.service.Cancel(f.ctx, f.user, "waits", freeB, 1, false); !errors.Is(err, ErrUpgradeRequired) {
		t.Fatal(err)
	}
	f.ok(f.service.Cancel(f.ctx, f.user, "waits", deviceB, 1, false))
	f.ok(f.service.Cancel(f.ctx, f.user, "waits", deviceB, 1, false))
	f.ok(f.create("paused", "paused", "", deviceA, time.Hour, sentResult))
	if state := f.ok(f.service.Cancel(f.ctx, f.user, "paused", freeA, 1, false)); state.Status != "cancelled" {
		t.Fatalf("%+v", state)
	}
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Resume(f.ctx, f.user, "paused", deviceA, "r2", false, 2)))
}

func TestCampaignTransferMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("move", "scheduled", "", deviceA, 0, waitingResult))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Transfer(f.ctx, f.user, "move", deviceB, 0)))
	state := f.ok(f.service.Transfer(f.ctx, f.user, "move", deviceB, 1))
	if state.AssignedDeviceID != deviceB.ID || state.AssignedDeviceLabel != deviceB.Label || state.ControlVersion != 2 {
		t.Fatalf("%+v", state)
	}
	f.ok(f.service.Transfer(f.ctx, f.user, "move", deviceB, 1)) // the answer was lost
	if state := f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.service.Claim(f.ctx, f.user, "move", deviceA, "r", 2))); state.AssignedDeviceID != deviceB.ID {
		t.Fatalf("%+v", state)
	}
	f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.service.Reschedule(f.ctx, f.user, "move", deviceA, 2, f.clock, true)))
	f.ok(f.service.Claim(f.ctx, f.user, "move", deviceB, "r", 2))

	at := f.clock
	dto := CloudCampaignDTO{ID: "file", Name: "file", Status: "scheduled", ScheduledAt: &at, MessageMedia: []CampaignMediaItem{{Name: "a.png"}}}
	f.ok(f.service.CreateForDevice(f.ctx, f.user, dto, deviceA, f.user.ExternalID, CampaignRunReport{}))
	if _, err := f.service.Transfer(f.ctx, f.user, "file", deviceB, 1); !errors.Is(err, ErrCampaignInput) {
		t.Fatal(err)
	}
}

// Requests of older clients keep their answers, and cannot change a campaign that has a device.
func TestCampaignOlderClientsMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.old("waits", "scheduled", true)
	f.old("paused", "paused", true)
	f.old("sent", "paused", false)
	f.old("cancel", "scheduled", true)
	f.old("again", "running", false)
	legacy := "LEGACY_CAMPAIGN_UNSUPPORTED"
	f.refused(legacy, nil, second(f.service.Transfer(f.ctx, f.user, "waits", deviceB, 0)))
	f.refused(legacy, nil, second(f.service.Cancel(f.ctx, f.user, "waits", deviceB, 0, false)))
	f.refused(legacy, nil, second(f.service.Claim(f.ctx, f.user, "waits", deviceA, "r", 1)))
	f.refused(legacy, nil, second(f.service.Resume(f.ctx, f.user, "sent", deviceA, "r", false, 0)))
	f.refused(legacy, nil, second(f.service.RequestCancel(f.ctx, f.user, "again", false, 1)))
	f.refused(legacy, nil, second(f.service.Progress(f.ctx, f.user, "again", deviceA, report("r", ""))))

	// The device that has it takes it with its next action.
	for _, id := range []string{"waits", "paused"} {
		if state := f.ok(f.service.Reschedule(f.ctx, f.user, id, deviceA, 0, f.clock.Add(time.Hour), true)); state.AssignedDeviceID != deviceA.ID || state.Status != "scheduled" {
			t.Fatalf("%+v", state)
		}
	}
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Reschedule(f.ctx, f.user, "sent", deviceA, 0, f.clock, true)))
	f.ok(f.service.Resume(f.ctx, f.user, "sent", deviceA, "r", true, 0))
	f.ok(f.service.Cancel(f.ctx, f.user, "cancel", freeA, 0, true))
	if state := f.ok(f.create("again", "running", "r", deviceA, 0, "")); !state.RunActive || state.AssignedDeviceID != deviceA.ID {
		t.Fatalf("%+v", state)
	}

	// An older upload or change that arrives now.
	before := f.stored("sent")
	late := CloudCampaignDTO{ID: "sent", Name: "old", Status: "scheduled", Version: 99, Deleted: true}
	if result, err := f.service.PushByUser(f.ctx, f.user, []CloudCampaignUpsert{late}); err != nil || result["sent"] != "unchanged" {
		t.Fatal(result, err)
	}
	_, err := f.service.UpdateByUser(f.ctx, f.user, "sent", late)
	f.refused("CAMPAIGN_CHANGED", nil, err)
	after := f.stored("sent")
	if after.Name != "sent" || after.Status != "running" || after.IsDeleted || after.Version != before.Version || after.ActiveRunToken != "r" {
		t.Fatalf("%+v", after)
	}

	// The order of a CSV and the time of the creation come back.
	rows := `[{"contactId":"b@c.us","status":"pending","placeholders":{"n":"1"},"csvMessageType":"text","messageContent":"x"},{"contactId":"a@c.us","status":"pending","placeholders":{}},{"contactId":"b@c.us","status":"pending","placeholders":{"n":"2"}}]`
	f.ok(f.create("csv", "running", "r", deviceA, 0, rows))
	dto, err := f.service.GetByUser(f.ctx, f.user, "csv")
	if err != nil || dto.CreatedAt.IsZero() {
		t.Fatal(dto, err)
	}
	raw, _ := json.Marshal(dto.ContactResults)
	sameJSON(t, string(raw), rows)
	f.old("csv-old", "paused", false)
	if dto, err = f.service.GetByUser(f.ctx, f.user, "csv-old"); err != nil {
		t.Fatal(err)
	}
	dto.StoredResults = []byte(rows)
	if _, err = f.service.UpdateByUser(f.ctx, f.user, "csv-old", *dto); err != nil {
		t.Fatal(err)
	}
	dto, _ = f.service.GetByUser(f.ctx, f.user, "csv-old")
	dto.Name = "renamed" // a change without results
	if dto, err = f.service.UpdateByUser(f.ctx, f.user, "csv-old", *dto); err != nil || dto.CreatedAt.IsZero() {
		t.Fatal(dto, err)
	}
	raw, _ = json.Marshal(dto.ContactResults)
	sameJSON(t, string(raw), rows)
}

func TestCampaignDeletionMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("known", "running", "r", deviceA, 0, ""))
	for _, id := range []string{"known", "never seen"} {
		for range 2 {
			if err := f.service.DeleteByUser(f.ctx, f.user, id, deviceA, false); err != nil {
				t.Fatal(err)
			}
		}
		f.refused("CAMPAIGN_DELETED", nil, second(f.create(id, "running", "r", deviceA, 0, "")))
		f.refused("CAMPAIGN_DELETED", nil, second(f.service.Progress(f.ctx, f.user, id, deviceA, report("r", ""))))
		_, err := f.service.GetForDevice(f.ctx, f.user, id)
		f.refused("CAMPAIGN_DELETED", nil, err)
		// Older clients get the answers of before.
		if dto, err := f.service.GetByUser(f.ctx, f.user, id); dto != nil || err != nil {
			t.Fatal(dto, err)
		}
		if dto, err := f.service.CreateByUser(f.ctx, f.user, CloudCampaignDTO{ID: id, Name: id}); err != nil || !dto.Deleted {
			t.Fatal(dto, err)
		}
	}
	pulled, err := f.service.PullByUser(f.ctx, f.user, time.Time{})
	if err != nil || len(pulled) != 2 || !pulled[0].Deleted || !pulled[1].Deleted {
		t.Fatal(pulled, err)
	}

	// The ID of another seat is not touched.
	other := models.User{TenantID: f.user.TenantID, ExternalID: "6580000002@c.us", Status: "active"}
	createCredentialFixtures(t, f.db, &other)
	f.ok(f.create("mine", "running", "r", deviceA, 0, ""))
	if err := f.service.DeleteByUser(f.ctx, &other, "mine", deviceA, false); err != nil || f.stored("mine").IsDeleted {
		t.Fatal(err)
	}
	if state := f.refused("CAMPAIGN_CHANGED", nil, f.service.DeleteByUser(f.ctx, &other, "mine", deviceA, true)); state != nil || f.stored("mine").IsDeleted {
		t.Fatal("replacement for another seat")
	}
	f.user = &other
	if _, err := f.create("mine", "running", "r", deviceA, 0, ""); !errors.Is(err, ErrCampaignIDUsed) {
		t.Fatal(err)
	}
}

func TestCampaignNumbersMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.old("older", "scheduled", true)
	f.ok(f.create("new", "scheduled", "", deviceA, 0, waitingResult))
	listed := func() (ids []string) {
		t.Helper()
		campaigns, _, err := f.service.ListForDevice(f.ctx, f.user, "scheduled")
		if err != nil {
			t.Fatal(err)
		}
		for _, campaign := range campaigns {
			ids = append(ids, campaign.ID)
			if len(campaign.ContactResults) > 0 {
				t.Error("the list has the results")
			}
		}
		return ids
	}
	if got := listed(); len(got) != 2 {
		t.Fatal(got)
	}
	if all, err := f.service.ListByUser(f.ctx, f.user); err != nil || len(all) != 2 {
		t.Fatal(all, err)
	}
	// An administrator gives the seat another number.
	f.user.ExternalID = "6580000009@c.us"
	if got := listed(); len(got) != 0 {
		t.Fatal(got)
	}
	if state := f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.service.Claim(f.ctx, f.user, "new", deviceA, "r", 1))); state != nil {
		t.Fatalf("shows the campaign of another number: %+v", state)
	}
	f.refused("NOT_ASSIGNED_DEVICE", nil, f.service.DeleteByUser(f.ctx, f.user, "new", deviceA, false))
	f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.service.Resume(f.ctx, f.user, "older", deviceA, "r", true, 0)))
	if all, err := f.service.ListByUser(f.ctx, f.user); err != nil || len(all) != 0 {
		t.Fatal(all, err)
	}
	f.user.ExternalID = "acct:1"
	f.refused("NOT_ASSIGNED_DEVICE", nil, second(f.create("unbound", "running", "r", deviceA, 0, "")))
}

func TestCampaignDevicesMigrationMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	createBaselineTables(t, db, "cloud_campaigns")
	tenant := models.Tenant{Code: "home", ExternalID: "home", IsActive: true}
	createCredentialFixtures(t, db, &tenant)
	bound := models.User{TenantID: tenant.ID, ExternalID: "6580000001@c.us", Status: "active"}
	unbound := models.User{TenantID: tenant.ID, ExternalID: "acct:x", Status: "active"}
	createCredentialFixtures(t, db, &bound, &unbound)
	insert := func(id string, workspace, user uint) {
		if err := db.Exec("INSERT INTO cloud_campaigns (campaign_id, tenant_id,user_id, is_deleted) VALUES (?, ?, ?, 0)", id, workspace, user).Error; err != nil {
			t.Fatal(err)
		}
	}
	insert("bound", tenant.ID, bound.ID)
	insert("previous", tenant.ID+1, bound.ID)
	insert("unbound", tenant.ID, unbound.ID)
	insert("nobody", tenant.ID, 999)
	for range 2 {
		if err := applyMigration(t, db, "20261226_001_campaign_devices_mysql.sql"); err != nil {
			t.Fatal(err)
		}
	}
	insert("older server", tenant.ID, bound.ID)
	for id, want := range map[string]string{"bound": bound.ExternalID, "unbound": "", "nobody": "", "older server": "", "previous": ""} {
		var row models.CloudCampaign
		if err := db.Where("campaign_id = ?", id).Take(&row).Error; err != nil || row.WhatsAppNumber != want || row.AssignedDeviceID != "" || row.ControlVersion != 0 {
			t.Errorf("%s: %+v, %v", id, row, err)
		}
	}
}

func TestCampaignTwoDevicesMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("race", "scheduled", "", deviceA, 0, waitingResult))
	var wg sync.WaitGroup
	ready := make(chan struct{})
	var states [2]*CampaignState
	var errs [2]error
	for i, d := range []CampaignDevice{deviceA, deviceB} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-ready
			states[i], errs[i] = f.service.Claim(f.ctx, f.user, "race", d, "same-run", 1)
		}()
	}
	close(ready)
	wg.Wait()
	winner := f.ok(states[0], errs[0])
	loser := f.refused("NOT_ASSIGNED_DEVICE", states[1], errs[1])
	if !winner.RunActive || winner.ControlVersion != 2 || loser == nil || loser.RunActive || f.stored("race").AssignedDeviceID != deviceA.ID {
		t.Fatalf("unexpected claim states: %+v %+v", winner, loser)
	}
	if other := f.ok(f.create("race", "running", "same-run", deviceB, 0, "")); other.RunActive {
		t.Fatal("a repeated creation granted the other device a run")
	}
}

func TestCampaignResumeRetryMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("resume", "scheduled", "", deviceA, -3*time.Hour, waitingResult))
	resume := func(token string, version uint) (*CampaignState, error) {
		return f.service.Resume(f.ctx, f.user, "resume", deviceA, token, false, version)
	}
	missed := f.refused("SCHEDULE_MISSED", nil, second(resume("first", 1)))
	if missed.Status != "paused" || missed.RunActive {
		t.Fatal(missed)
	}
	f.refused("CAMPAIGN_CHANGED", nil, second(resume("first", 1)))
	first := f.ok(resume("second", missed.ControlVersion))
	secondRun := f.ok(resume("third", first.ControlVersion))
	if !secondRun.RunActive || secondRun.ControlVersion <= first.ControlVersion {
		t.Fatal(secondRun)
	}
	stale := f.refused("CAMPAIGN_CHANGED", nil, second(resume("second", missed.ControlVersion)))
	if stale.RunActive || f.stored("resume").ActiveRunToken != "third" {
		t.Fatal(stale)
	}
	f.ok(f.service.Release(f.ctx, f.user, "resume", deviceA, CampaignRelease{CampaignRunReport: report("third", sentResult), Status: "paused"}))
	f.refused("CAMPAIGN_CHANGED", nil, second(resume("second", missed.ControlVersion)))
	if f.stored("resume").Status != "paused" {
		t.Fatal("a replay restarted a paused campaign")
	}
}

func TestCampaignLegacyWritesMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.old("old", "scheduled", true)
	old := CloudCampaignDTO{ID: "old", Name: "updated", Status: "paused", Version: 5}
	if dto, err := f.service.UpdateByUser(f.ctx, f.user, "old", old); err != nil || dto.Name != "updated" {
		t.Fatal(dto, err)
	}
	old.Name = "synced"
	if got, err := f.service.PushByUser(f.ctx, f.user, []CloudCampaignUpsert{old}); err != nil || got["old"] != "ok" || f.stored("old").Name != "synced" {
		t.Fatal(got, err)
	}
	stale := f.stored("old")
	f.ok(f.service.Resume(f.ctx, f.user, "old", deviceA, "adopt", true, 0))
	stale.Status = "cancelled"
	if err := f.service.repo.Update(f.ctx, &stale); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal(err)
	}
	f.user.ExternalID = "another@c.us"
	if dto, err := f.service.GetByUser(f.ctx, f.user, "old"); err != nil || dto != nil {
		t.Fatal(dto, err)
	}
	if rows, err := f.service.PullByUser(f.ctx, f.user, time.Time{}); err != nil || len(rows) != 0 {
		t.Fatal(rows, err)
	}
	if got, err := f.service.PushByUser(f.ctx, f.user, []CloudCampaignUpsert{old}); err != nil || got["old"] != "conflict" {
		t.Fatal(got, err)
	}
	f.refused("NOT_ASSIGNED_DEVICE", nil, f.service.DeleteByUser(f.ctx, f.user, "old", CampaignDevice{}, false))
	if row := f.stored("old"); row.IsDeleted || row.Status != "running" || row.Version != 5 {
		t.Fatal("legacy write changed the adopted campaign")
	}
}

func TestCampaignAdminDeletionMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("admin", "running", "run", deviceA, 0, waitingResult))
	f.ok(f.service.RequestCancel(f.ctx, f.user, "admin", true, 1))
	before := f.stored("admin")
	admin := NewAdminCampaignService(repositories.NewAdminCampaignRepository(f.db))
	id := strconv.Itoa(int(before.ID))
	view, err := admin.GetCampaign(f.ctx, id)
	if err != nil || !view.ForceCancelled || view.CancelRequestedAt == nil || view.AssignedDeviceLabel != deviceA.Label {
		t.Fatal(view, err)
	}
	for _, scope := range [][2]uint{{view.TenantID + 1, view.UserID}, {view.TenantID, view.UserID + 1}} {
		if err := admin.DeleteCampaign(f.ctx, id, scope[0], scope[1]); err != nil || f.stored("admin").IsDeleted {
			t.Fatal("campaign selection", err)
		}
	}
	if err := admin.DeleteCampaign(f.ctx, id, view.TenantID, view.UserID); err != nil {
		t.Fatal(err)
	}
	after := f.stored("admin")
	if !after.IsDeleted || after.ControlVersion != before.ControlVersion+1 || after.Version != before.Version {
		t.Fatal("unexpected deletion versions")
	}
	f.refused("CAMPAIGN_DELETED", nil, second(f.service.Progress(f.ctx, f.user, "admin", deviceA, report("run", sentResult))))
}

func TestCampaignCompletedResultsMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("done", "running", "run", deviceA, 0, waitingResult))
	f.ok(f.service.Release(f.ctx, f.user, "done", deviceA, CampaignRelease{CampaignRunReport: report("run", waitingResult), Status: "completed"}))
	late := f.ok(f.service.Release(f.ctx, f.user, "done", deviceA, CampaignRelease{CampaignRunReport: report("run", sentResult), Status: "failed"}))
	if late.Status != "completed" || late.SuccessCount != 1 || late.FailedCount != 0 || late.ControlVersion != 2 || late.ProgressVersion != 1 {
		t.Fatal(late)
	}
	again := f.ok(f.create("done", "running", "run", deviceA, 0, waitingResult))
	if again.RunActive || again.Status != "completed" || again.SuccessCount != 1 {
		t.Fatal(again)
	}
	f.ok(f.create("queued", "scheduled", "", deviceA, time.Hour, waitingResult))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Progress(f.ctx, f.user, "queued", deviceA, report("run", sentResult))))
}

func TestCampaignWorkspaceMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("schedule", "scheduled", "", deviceA, 0, waitingResult))
	f.old("legacy", "paused", false)
	other := *f.user
	other.TenantID++
	if items, err := f.service.ListByUser(f.ctx, &other); err != nil || len(items) != 0 {
		t.Error("workspace list", len(items), err)
	}
	if items, _, err := f.service.ListForDevice(f.ctx, &other, ""); err != nil || len(items) != 0 {
		t.Error("device list", len(items), err)
	}
	if items, err := f.service.PullByUser(f.ctx, &other, time.Time{}); err != nil || len(items) != 0 {
		t.Error("workspace sync", len(items), err)
	}
	if item, err := f.service.GetByUser(f.ctx, &other, "legacy"); err != nil || item != nil {
		t.Error("legacy detail", err)
	}
	if item, err := f.service.UpdateByUser(f.ctx, &other, "legacy", CloudCampaignDTO{ID: "legacy", Name: "changed"}); err != nil || item != nil {
		t.Error("legacy update", err)
	}
	if err := f.service.DeleteByUser(f.ctx, &other, "legacy", deviceA, false); err != nil || f.stored("legacy").IsDeleted {
		t.Error("workspace delete", err)
	}
	if result, err := f.service.PushByUser(f.ctx, &other, []CloudCampaignUpsert{{ID: "legacy", Name: "next"}}); err != nil || result["legacy"] != "conflict" {
		t.Fatal(result, err)
	}
	if _, err := f.service.CreateForDevice(f.ctx, &other, CloudCampaignDTO{ID: "schedule", Name: "new", Status: "paused"}, deviceA, other.ExternalID, CampaignRunReport{}); !errors.Is(err, ErrCampaignIDUsed) {
		t.Fatal(err)
	}
	f.refused("CAMPAIGN_NOT_FOUND", nil, second(f.service.Claim(f.ctx, &other, "schedule", deviceA, "go", 1)))
	stale := f.stored("legacy")
	stale.TenantID = other.TenantID
	if err := f.service.repo.Update(f.ctx, &stale); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal(err)
	}
	_, err := f.service.GetForDevice(f.ctx, &other, "schedule")
	f.refused("CAMPAIGN_NOT_FOUND", nil, err)
	f.refused("CAMPAIGN_NOT_FOUND", nil, second(f.service.Reschedule(f.ctx, &other, "schedule", deviceA, 1, f.clock.Add(time.Hour), false)))
	if row := f.stored("schedule"); row.ControlVersion != 1 {
		t.Fatal("unexpected version")
	}
}

func TestCampaignReportFormatsMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("formats", "running", "r", deviceA, 0, waitingResult))
	aliases := `{"a@c.us":[{"status":"success"}],"a@c_$_us":[{"status":"success"}]}`
	if _, err := f.service.Progress(f.ctx, f.user, "formats", deviceA, report("r", aliases)); !errors.Is(err, ErrCampaignResults) {
		t.Error("duplicate recipient", err)
	}
	if err := f.db.Model(&models.CloudCampaign{}).Where("campaign_id = ?", "formats").Update("contact_results", `"[]"`).Error; err != nil {
		t.Fatal(err)
	}
	f.ok(f.service.RequestCancel(f.ctx, f.user, "formats", false, 1))
	if _, err := f.service.Progress(f.ctx, f.user, "formats", deviceA, report("r", sentResult)); err == nil || errors.Is(err, ErrCampaignResults) {
		t.Error("stored results", err)
	}
	if state := f.ok(f.service.Progress(f.ctx, f.user, "formats", deviceA, report("r", ""))); !state.CancelRequested {
		t.Fatal("missing cancellation")
	}
	if state := f.ok(f.service.Release(f.ctx, f.user, "formats", deviceA, CampaignRelease{CampaignRunReport: report("r", ""), Status: "cancelled"})); state.Status != "cancelled" {
		t.Fatal("release")
	}
}

func TestCampaignInputMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	bad := time.Date(999, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, dto := range []CloudCampaignDTO{
		{ID: "long", Name: strings.Repeat("x", 256), Status: "paused"},
		{ID: "date", Name: "date", Status: "scheduled", ScheduledAt: &bad},
	} {
		if _, err := f.service.CreateForDevice(f.ctx, f.user, dto, deviceA, f.user.ExternalID, CampaignRunReport{}); !errors.Is(err, ErrCampaignInput) {
			t.Error(dto.ID, err)
		}
	}
	f.ok(f.create("schedule", "scheduled", "", deviceA, 0, waitingResult))
	if _, err := f.service.Reschedule(f.ctx, f.user, "schedule", deviceA, 1, bad, false); !errors.Is(err, ErrCampaignInput) {
		t.Error("reschedule", err)
	}
	f.ok(f.create("run", "running", "r", deviceA, 0, waitingResult))
	if _, err := f.service.Release(f.ctx, f.user, "run", deviceA, CampaignRelease{CampaignRunReport: report("r", ""), Status: "paused", EndedAt: &bad}); !errors.Is(err, ErrCampaignInput) {
		t.Error("release", err)
	}
	f.old("free", "paused", false)
	if err := f.service.DeleteByUser(f.ctx, f.user, "free", freeA, false); err != nil || !f.stored("free").IsDeleted {
		t.Error("legacy delete", err)
	}
	f.user.ExternalID = ""
	dto := CloudCampaignDTO{ID: "old", Name: "old"}
	if _, err := f.service.CreateByUser(f.ctx, f.user, dto); err == nil {
		t.Error("create without number")
	}
	if _, err := f.service.UpdateByUser(f.ctx, f.user, dto.ID, dto); err == nil {
		t.Error("update without number")
	}
	if _, err := f.service.PushByUser(f.ctx, f.user, []CloudCampaignUpsert{dto}); err == nil {
		t.Error("sync without number")
	}
}

func TestCampaignControlVersionsMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("time", "scheduled", "", deviceA, -time.Minute, waitingResult))
	f.ok(f.service.Reschedule(f.ctx, f.user, "time", deviceA, 1, f.clock, false))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Claim(f.ctx, f.user, "time", deviceA, "previous", 1)))
	f.ok(f.service.Claim(f.ctx, f.user, "time", deviceA, "first", 2))
	f.ok(f.service.Resume(f.ctx, f.user, "time", deviceA, "second", false, 3))
	for _, force := range []bool{false, true} {
		f.refused("CAMPAIGN_CHANGED", nil, second(f.service.RequestCancel(f.ctx, f.user, "time", force, 3)))
	}
	pending := f.ok(f.service.RequestCancel(f.ctx, f.user, "time", false, 4))
	if pending.ControlVersion != 5 || !pending.CancelRequested {
		t.Fatal(pending)
	}
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Resume(f.ctx, f.user, "time", deviceA, "first", false, 2)))
	f.refused("CANCEL_REQUESTED", nil, second(f.service.Resume(f.ctx, f.user, "time", deviceA, "third", false, 5)))
	if row := f.stored("time"); row.Status != "running" || row.ActiveRunToken != "second" || row.ControlVersion != 5 {
		t.Fatal("pending run changed")
	}
	for range 2 {
		state := f.ok(f.service.RequestCancel(f.ctx, f.user, "time", true, 5))
		if state.ControlVersion != 6 || !state.ForceCancelled || state.Status != "cancelled" {
			t.Fatal(state)
		}
	}
}

func TestCampaignScheduleAndReportsMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	if _, err := f.create("sent", "scheduled", "", deviceA, 0, sentResult); !errors.Is(err, ErrCampaignInput) {
		t.Fatal(err)
	}
	if _, err := f.create("token", "scheduled", "run", deviceA, 0, waitingResult); !errors.Is(err, ErrCampaignInput) {
		t.Fatal(err)
	}
	f.ok(f.create("started", "scheduled", "", deviceA, 0, waitingResult))
	if err := f.db.Model(&models.CloudCampaign{}).Where("campaign_id = ?", "started").Update("contact_results", sentResult).Error; err != nil {
		t.Fatal(err)
	}
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Transfer(f.ctx, f.user, "started", deviceB, 1)))
	f.ok(f.create("claimed", "scheduled", "", deviceA, 0, waitingResult))
	f.ok(f.service.Claim(f.ctx, f.user, "claimed", deviceA, "r", 1))
	future := f.clock.Add(time.Hour)
	paused := f.ok(f.service.Release(f.ctx, f.user, "claimed", deviceA, CampaignRelease{CampaignRunReport: report("r", ""), Status: "paused", EndedAt: &future}))
	if row := f.stored("claimed"); row.PausedAt == nil || !row.PausedAt.Equal(f.clock) {
		t.Fatal("unexpected pause time")
	}
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Reschedule(f.ctx, f.user, "claimed", deviceA, paused.ControlVersion, future, false)))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Transfer(f.ctx, f.user, "claimed", deviceB, paused.ControlVersion)))
	current := f.ok(f.service.Resume(f.ctx, f.user, "claimed", deviceA, "next", false, paused.ControlVersion))
	late := f.ok(f.service.Progress(f.ctx, f.user, "claimed", deviceA, report("r", sentResult)))
	if late.SuccessCount != 1 || late.ProgressVersion != 1 || late.RunActive {
		t.Fatal(late)
	}
	ack := strings.Replace(sentResult, `"messageId":"m"`, `"messageId":"m","ackStatus":"read"`, 1)
	late = f.ok(f.service.Release(f.ctx, f.user, "claimed", deviceA, CampaignRelease{CampaignRunReport: report("r", ack), Status: "completed"}))
	if late.Status != "running" || late.ProgressVersion != 2 || late.ControlVersion != current.ControlVersion || late.RunActive || f.stored("claimed").ActiveRunToken != "next" {
		t.Fatal(late)
	}
	sameJSON(t, string(f.stored("claimed").ContactResults), ack)
	f.old("older", "scheduled", true)
	f.clock = f.clock.Add(4 * time.Hour)
	missed := f.refused("SCHEDULE_MISSED", nil, second(f.service.Resume(f.ctx, f.user, "older", deviceA, "go", true, 0)))
	if missed.AssignedDeviceID != deviceA.ID || missed.Status != "paused" || f.stored("older").AssignedDeviceID != deviceA.ID {
		t.Fatal(missed)
	}
}

// Both requests have reached the insert after looking up the same campaign.
type simultaneousCampaignCreates struct {
	repositories.CloudCampaignRepository
	ready chan struct{}
}

func (r simultaneousCampaignCreates) Create(ctx context.Context, row *models.CloudCampaign) error {
	select {
	case r.ready <- struct{}{}:
	case <-r.ready:
	case <-ctx.Done():
		return ctx.Err()
	}
	return r.CloudCampaignRepository.Create(ctx, row)
}

func TestCampaignConcurrentCreationMySQL(t *testing.T) {
	for _, remove := range []bool{false, true} {
		name := "two creations"
		if remove {
			name = "creation and deletion"
		}
		t.Run(name, func(t *testing.T) {
			f := newCampaignFixture(t)
			f.service.repo = simultaneousCampaignCreates{f.service.repo, make(chan struct{})}
			ctx, cancel := context.WithTimeout(f.ctx, 10*time.Second)
			defer cancel()
			f.ctx = ctx
			var wg sync.WaitGroup
			var states [2]*CampaignState
			var errs [2]error
			for i := range 2 {
				wg.Go(func() {
					if i == 1 && remove {
						errs[i] = f.service.DeleteByUser(ctx, f.user, "new", deviceA, false)
						return
					}
					states[i], errs[i] = f.create("new", "running", "first", deviceA, 0, waitingResult)
				})
			}
			wg.Wait()
			if remove {
				if errs[1] != nil || !f.stored("new").IsDeleted {
					t.Fatal("deletion", errs[1])
				}
				if errs[0] != nil {
					f.refused("CAMPAIGN_DELETED", states[0], errs[0])
				}
				f.refused("CAMPAIGN_DELETED", nil, second(f.create("new", "running", "first", deviceA, 0, waitingResult)))
			} else {
				for i, state := range states {
					if errs[i] != nil || !state.RunActive || state.ControlVersion != 1 {
						t.Fatal(i, state, errs[i])
					}
				}
			}
		})
	}
}

func TestCampaignConcurrentControlsMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	for _, action := range []string{"transfer", "cancel"} {
		f.ok(f.create(action, "scheduled", "", deviceA, 0, waitingResult))
		start := make(chan struct{})
		var wg sync.WaitGroup
		var claim, other *CampaignState
		var claimErr, otherErr error
		wg.Go(func() { <-start; claim, claimErr = f.service.Claim(f.ctx, f.user, action, deviceA, "run", 1) })
		wg.Go(func() {
			<-start
			if action == "transfer" {
				other, otherErr = f.service.Transfer(f.ctx, f.user, action, deviceB, 1)
			} else {
				other, otherErr = f.service.Cancel(f.ctx, f.user, action, deviceB, 1, false)
			}
		})
		close(start)
		wg.Wait()
		row := f.stored(action)
		if row.ControlVersion != 2 {
			t.Fatal(action, row.ControlVersion)
		}
		if claimErr == nil {
			if !claim.RunActive || row.Status != "running" || row.AssignedDeviceID != deviceA.ID {
				t.Fatal(action, claim)
			}
			f.refused("CAMPAIGN_ALREADY_RUNNING", other, otherErr)
		} else {
			f.ok(other, otherErr)
			if action == "transfer" {
				f.refused("NOT_ASSIGNED_DEVICE", claim, claimErr)
				if row.AssignedDeviceID != deviceB.ID || row.Status != "scheduled" {
					t.Fatal("transfer")
				}
			} else {
				f.refused("CAMPAIGN_CHANGED", claim, claimErr)
				if row.Status != "cancelled" {
					t.Fatal("cancel")
				}
			}
		}
	}
}

func TestCampaignResultLimitMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	results := func(id string, size int) string {
		prefix := `{"` + id + `":[{"contactId":"` + id + `","status":"pending","messageContent":"`
		const suffix = `"}]}`
		return prefix + strings.Repeat("x", size-len(prefix)-len(suffix)) + suffix
	}
	const limit = 16 << 20
	if _, err := f.create("too-large", "running", "r", deviceA, 0, results("first", limit+1)); !errors.Is(err, ErrCampaignResults) {
		t.Fatal("creation limit", err)
	}
	f.ok(f.create("large", "running", "r", deviceA, 0, results("first", limit)))
	// The two objects become one and share a comma in place of two braces.
	f.ok(f.service.Progress(f.ctx, f.user, "large", deviceA, report("r", results("second", limit+1))))
	if _, err := f.service.Progress(f.ctx, f.user, "large", deviceA, report("r", results("third", 128))); !errors.Is(err, ErrCampaignResults) {
		t.Fatal(err)
	}
	row := f.stored("large")
	var compact bytes.Buffer
	if err := json.Compact(&compact, row.ContactResults); err != nil || compact.Len() != 32<<20 || row.ProgressVersion != 1 {
		t.Fatal("stored results", compact.Len(), row.ProgressVersion, err)
	}
	t.Logf("Stored and read back %d bytes of encoded results", compact.Len())
	_, err := f.service.UpdateByUser(f.ctx, f.user, "large", CloudCampaignDTO{ID: "large", StoredResults: row.ContactResults})
	f.refused("CAMPAIGN_CHANGED", nil, err)
}

func TestCampaignGrantedClaimMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("due", "scheduled", "", deviceA, 0, waitingResult))
	claim := func(run string, v uint) (*CampaignState, error) {
		return f.service.Claim(f.ctx, f.user, "due", deviceA, run, v)
	}
	f.ok(claim("run", 1))
	for _, v := range []uint{1, 2} {
		if s := f.ok(claim("run", v)); !s.RunActive || s.ControlVersion != 2 {
			t.Fatal("claim retry")
		}
	}
	for _, v := range []uint{0, 999} {
		t.Run("version "+strconv.Itoa(int(v)), func(t *testing.T) {
			_, err := claim("run", v)
			var refusal *CampaignRefusal
			if !errors.As(err, &refusal) || refusal.Code != "CAMPAIGN_CHANGED" {
				t.Fatal("unexpected claim version", err)
			}
		})
	}
	f.ok(f.service.RequestCancel(f.ctx, f.user, "due", false, 2))
	f.refused("CAMPAIGN_ALREADY_RUNNING", nil, second(claim("other", 1)))
	f.refused("CAMPAIGN_CHANGED", nil, second(claim("run", 999)))
	f.refused("CANCEL_REQUESTED", nil, second(claim("run", 1)))
	f.ok(f.create("immediate", "running", "go", deviceA, 0, waitingResult))
	f.refused("CAMPAIGN_CHANGED", nil, second(f.service.Claim(f.ctx, f.user, "immediate", deviceA, "go", 1)))
}

func TestCampaignResumeCancellationMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("restart", "paused", "", deviceA, 0, waitingResult))
	resume := func(run string, v uint) (*CampaignState, error) {
		return f.service.Resume(f.ctx, f.user, "restart", deviceA, run, false, v)
	}
	f.ok(resume("current", 1))
	f.ok(f.service.RequestCancel(f.ctx, f.user, "restart", false, 2))
	f.refused("CAMPAIGN_CHANGED", nil, second(resume("previous", 1)))
	f.refused("CAMPAIGN_CHANGED", nil, second(resume("current", 0)))
	state := f.refused("CANCEL_REQUESTED", nil, second(resume("current", 1)))
	if !state.CancelRequested || state.RunActive || state.Status != "running" || state.ControlVersion != 3 {
		t.Fatal(state)
	}
	done := f.ok(f.service.Release(f.ctx, f.user, "restart", deviceA, CampaignRelease{CampaignRunReport: report("current", ""), Status: "cancelled"}))
	if done.Status != "cancelled" {
		t.Fatal(done)
	}
}

func TestCampaignLargeCSVMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	const total = 10000
	message := strings.Repeat("x", 1500)
	rows := make([]CampaignContactResult, total)
	contacts := make([]string, total)
	for i := range rows {
		contacts[i] = strconv.Itoa(1000000000+i/2) + "@c.us"
		rows[i] = CampaignContactResult{ContactID: contacts[i], Status: "pending", CsvMessageType: "text", MessageContent: &message, Placeholders: json.RawMessage(`{"name":"Ada"}`)}
	}
	initial, err := json.Marshal(rows)
	if err != nil || len(initial) < 15<<20 || len(initial) > 16<<20 {
		t.Fatal(len(initial), err)
	}
	dto := CloudCampaignDTO{ID: "csv", Name: "CSV", Status: "running", ContactIDs: contacts}
	f.ok(f.service.CreateForDevice(f.ctx, f.user, dto, deviceA, f.user.ExternalID, CampaignRunReport{RunToken: "send", ContactResults: initial}))
	for part := range 2 {
		var updates []json.RawMessage
		for i := part; i < total; i += 2 {
			updates = append(updates, json.RawMessage(fmt.Sprintf(`{"resultIndex":%d,"contactId":%q,"status":"success","messageId":"%040d","sentAt":"2026-12-25T12:00:00Z","ackStatus":"sent"}`, i, contacts[i], i)))
		}
		body, err := json.Marshal(updates)
		if err != nil {
			t.Fatal(err)
		}
		state := f.ok(f.service.Progress(f.ctx, f.user, "csv", deviceA, CampaignRunReport{RunToken: "send", ContactResults: body}))
		if state.SuccessCount != (part+1)*total/2 || state.ProgressVersion != uint(part+1) {
			t.Fatal(state)
		}
	}
	done := f.ok(f.service.Release(f.ctx, f.user, "csv", deviceA, CampaignRelease{CampaignRunReport: report("send", ""), Status: "completed"}))
	if done.Status != "completed" || done.SuccessCount != total || done.FailedCount != 0 {
		t.Fatal(done)
	}
	stored := f.stored("csv")
	results, err := decodeCampaignResults(stored.ContactResults)
	if err != nil || len(results.rows) != total {
		t.Fatal(len(results.rows), err)
	}
	final, err := results.encode()
	if err != nil || len(final) <= 16<<20 || len(final) > 32<<20 {
		t.Fatal(len(final), err)
	}
	t.Logf("CSV bytes at creation %d, after delivery %d", len(initial), len(final))
	for i, row := range results.rows {
		if row.ContactID != contacts[i] || row.MessageID != fmt.Sprintf("%040d", i) || row.MessageContent == nil || *row.MessageContent != message || row.AckStatus != "sent" {
			t.Fatal("unexpected CSV row", i)
		}
	}
}

func TestCampaignReleaseBeforeResumeMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("restart", "running", "first", deviceA, 0, waitingResult))
	release := CampaignRelease{CampaignRunReport: report("next", ""), Status: "paused"}
	early := f.ok(f.service.Release(f.ctx, f.user, "restart", deviceA, release))
	if early.Status != "running" || early.ControlVersion != 1 {
		t.Fatal(early)
	}
	f.ok(f.service.Resume(f.ctx, f.user, "restart", deviceA, "next", false, 1))
	if retried := f.ok(f.service.Release(f.ctx, f.user, "restart", deviceA, release)); retried.Status != "paused" || retried.ControlVersion != 3 {
		t.Fatal(retried)
	}
}

func TestCampaignClaimOrReplacementMySQL(t *testing.T) {
	f := newCampaignFixture(t)
	f.ok(f.create("history", "paused", "", deviceA, 0, sentResult))
	history := f.refused("CAMPAIGN_CHANGED", nil, f.service.DeleteByUser(f.ctx, f.user, "history", deviceA, true))
	if history.SuccessCount != 1 || f.stored("history").IsDeleted {
		t.Fatal("delivery history changed")
	}

	f.ok(f.create("replace", "scheduled", "", deviceA, 0, waitingResult))
	start := make(chan struct{})
	var wg sync.WaitGroup
	var claim *CampaignState
	var claimErr, deleteErr error
	wg.Go(func() { <-start; claim, claimErr = f.service.Claim(f.ctx, f.user, "replace", deviceA, "run", 1) })
	wg.Go(func() { <-start; deleteErr = f.service.DeleteByUser(f.ctx, f.user, "replace", deviceB, true) })
	close(start)
	wg.Wait()
	row := f.stored("replace")
	if row.ControlVersion != 2 {
		t.Fatal(row.ControlVersion)
	}
	if claimErr == nil {
		conflict := f.refused("CAMPAIGN_ALREADY_RUNNING", nil, deleteErr)
		if row.IsDeleted || !claim.RunActive || conflict.Status != "running" || conflict.ControlVersion != 2 {
			t.Fatal("unexpected granted run")
		}
	} else {
		f.refused("CAMPAIGN_DELETED", claim, claimErr)
		if deleteErr != nil || !row.IsDeleted || row.ActiveRunToken != "" {
			t.Fatal("unexpected replacement", deleteErr)
		}
	}
}
