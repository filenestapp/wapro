package api

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestCampaignRoutesMySQL(t *testing.T) {
	db, router, auth, billing := cloudRouteFixture(t)
	create := func(value any) {
		t.Helper()
		if err := db.Create(value).Error; err != nil {
			t.Fatal(err)
		}
	}
	tenant := models.Tenant{Code: "campaign", ExternalID: "campaign", IsActive: true}
	create(&tenant)
	trialEnd := time.Now().Add(time.Hour)
	sub := billing.NewSubscription(t.Context(), true)
	sub.TenantID, sub.TrialEndsAt = tenant.ID, &trialEnd
	create(sub)
	login := func(tenantID uint, number string) string {
		t.Helper()
		user := models.User{TenantID: tenantID, ExternalID: number, Status: "active", Role: "owner"}
		create(&user)
		bearer, _, err := auth.GenerateTokenWithExpiry(user.ID, user.TenantID)
		if err != nil {
			t.Fatal(err)
		}
		return bearer
	}
	member := login(tenant.ID, "123@c.us")
	visitor := login(0, "visitor")
	actor := member
	const root = "/api/user/campaigns"
	const syncPath = "/api/user/sync/campaigns"
	request := func(t *testing.T, method, path, body string, status int, code string, contains ...string) string {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+actor)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		var envelope struct {
			Code    any
			Data    json.RawMessage
			Feature string
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil || rec.Code != status || fmt.Sprint(envelope.Code) != code || (status == 402 && envelope.Feature != "cloud_sync") {
			t.Fatalf("%s %s: got %d %s, want %d %s", method, path, rec.Code, rec.Body, status, code)
		}
		data := string(envelope.Data)
		for _, part := range contains {
			if !strings.Contains(data, part) {
				t.Fatalf("%s %s: missing %s in %s", method, path, part, data)
			}
		}
		return data
	}
	call := func(method, path, body string, status int, code string, contains ...string) string {
		t.Helper()
		return request(t, method, path, body, status, code, contains...)
	}
	due := time.Now().UTC().Add(-time.Minute).Format(time.RFC3339)
	schedule := func(id string) string {
		return fmt.Sprintf(`{"id":%q,"name":"News","status":"scheduled","assignedDeviceId":"a","assignedDeviceLabel":"Chrome A","whatsappNumber":"123@c.us","scheduledAt":%q,"createdAt":"2026-01-01T00:00:00Z","contactResults":[{"contactId":"a@c.us","status":"pending","csvMessageType":"text","messageContent":"Hello","placeholders":{"n":"one"}}]}`, id, due)
	}
	const a = `{"deviceId":"a","runToken":"first","expectedControlVersion":1}`
	const b = `{"deviceId":"b","deviceLabel":"Chrome B","runToken":"first","expectedControlVersion":1,"status":"paused"}`
	const refused = "UPGRADE_REQUIRED"
	call("GET", root+"/missing", "", 404, "404")
	call("POST", root+"/missing/pause", a, 404, "404")
	call("POST", root+"/missing/start", a, 404, "404")
	call("POST", root+"/missing/claim", a, 404, "CAMPAIGN_NOT_FOUND")
	call("POST", root, strings.Replace(schedule("wrong"), "123@c.us", "456@c.us", 1), 409, "NOT_ASSIGNED_DEVICE", "null")
	for _, id := range []string{"move", "finish", "stop", "free"} {
		call("POST", root, schedule(id), 200, "0", `"controlVersion":1`, `"runActive":false`)
	}
	for _, value := range []string{"", "%20", strings.Repeat("x", 65)} {
		t.Run("device query", func(t *testing.T) {
			request(t, "GET", root+"?deviceId="+value, "", 400, "400")
			request(t, "GET", root+"/move?deviceId="+value, "", 400, "400")
			request(t, "DELETE", root+"/move?deviceId="+value, "", 400, "400")
		})
	}
	for i, empty := range []string{"[]", "{}"} {
		t.Run("grouped results", func(t *testing.T) {
			body := fmt.Sprintf(`{"id":"group%d","name":"News","status":"paused","assignedDeviceId":"a","whatsappNumber":"123@c.us","contactResults":%s,"contactResultsMap":{"a@c_$_us":[{"status":"success"}]}}`, i, empty)
			request(t, "POST", root, body, 200, "0", `"successCount":1`)
		})
	}
	for _, action := range []string{"claim", "request-cancel"} {
		t.Run("version required "+action, func(t *testing.T) {
			request(t, "POST", root+"/missing/"+action, `{"deviceId":"a","runToken":"run"}`, 400, "400")
		})
	}
	list := call("GET", root+"?deviceId=b&status=scheduled", "", 200, "0", `"serverTime":`, `"assignedDeviceLabel":"Chrome A"`, `"whatsappNumber":"123@c.us"`, `"createdAt":"2026-01-01T00:00:00Z"`)
	if strings.Contains(list, "contactResults") {
		t.Fatal("campaign list includes results")
	}
	call("GET", root+"?deviceId=b&status=running", "", 200, "0", `"campaigns":[]`)
	call("GET", root+"/move?deviceId=b", "", 200, "0", `"contactResults":[`, `"messageContent":"Hello"`, `"csvMessageType":"text"`, `"placeholders":{"n":"one"}`)
	const replace = "?deviceId=a&unstartedOnly=true"
	t.Run("replacement before a run", func(t *testing.T) {
		request(t, "POST", root, schedule("waiting"), 200, "0")
		for _, id := range []string{"unseen", "waiting"} {
			for range 2 {
				request(t, "DELETE", root+"/"+id+replace, "", 200, "0")
			}
			request(t, "POST", root, schedule(id), 410, "CAMPAIGN_DELETED")
		}
	})
	t.Run("replacement after a grant", func(t *testing.T) {
		path := root + "/granted"
		request(t, "POST", root, schedule("granted"), 200, "0")
		request(t, "POST", path+"/claim", a, 200, "0")
		request(t, "DELETE", path+replace, "", 409, "CAMPAIGN_ALREADY_RUNNING", `"status":"running"`, `"controlVersion":2`)
		request(t, "POST", path+"/release", `{"deviceId":"a","runToken":"first","status":"paused"}`, 200, "0")
		request(t, "DELETE", path+replace, "", 409, "CAMPAIGN_CHANGED", `"status":"paused"`, `"controlVersion":3`)
		request(t, "GET", path+"?deviceId=a", "", 200, "0", `"controlVersion":3`)
		request(t, "DELETE", path+"?deviceId=a", "", 200, "0")
		request(t, "DELETE", path+replace, "", 409, "CAMPAIGN_CHANGED")
	})
	t.Run("replacement query", func(t *testing.T) {
		for _, query := range []string{"?unstartedOnly=true", "?deviceId=a&unstartedOnly=", "?deviceId=a&unstartedOnly=false", "?deviceId=a&unstartedOnly=1", replace + "&unstartedOnly=false"} {
			request(t, "DELETE", root+"/invalid"+query, "", 400, "400")
		}
		request(t, "POST", root, schedule("invalid"), 200, "0")
	})
	t.Run("partial CSV report", func(t *testing.T) {
		body := `{"id":"rows","name":"Rows","assignedDeviceId":"a","whatsappNumber":"123@c.us","status":"running","runToken":"r","contactResults":[{"contactId":"a@c.us","csvMessageType":"text","status":"pending"},{"contactId":"a@c.us","csvMessageType":"text","status":"pending"}]}`
		request(t, "POST", root, body, 200, "0")
		request(t, "POST", root+"/rows/progress", `{"deviceId":"a","runToken":"r","contactResults":[{"contactId":"a@c.us","status":"success","resultIndex":1}]}`, 200, "0", `"successCount":1`)
		request(t, "GET", root+"/rows?deviceId=a", "", 200, "0", `"contactResults":[{"contactId":"a@c.us","status":"pending","csvMessageType":"text"},{"contactId":"a@c.us","status":"success","csvMessageType":"text"}]`)
	})
	t.Run("partial report by recipient", func(t *testing.T) {
		body := `{"id":"messages","name":"Messages","assignedDeviceId":"a","whatsappNumber":"123@c.us","status":"running","runToken":"r","contactResults":{"a@c_$_us":[{"status":"pending"},{"status":"pending"}]}}`
		request(t, "POST", root, body, 200, "0")
		progress := root + "/messages/progress"
		request(t, "POST", progress, `{"deviceId":"a","runToken":"r","contactResults":{"a@c.us":[{"resultIndex":1,"status":"success"}]}}`, 200, "0", `"successCount":1`)
		request(t, "POST", progress, `{"deviceId":"a","runToken":"r","contactResults":{"a@c_$_us":[{"contactId":"a@c.us","resultIndex":0,"status":"failed"}]}}`, 200, "0", `"successCount":1`, `"failedCount":1`)
	})
	for id, results := range map[string]string{
		"other-contact":   `{"a@c.us":[{"resultIndex":0,"contactId":"b@c.us","status":"success"}]}`,
		"empty-recipient": `{"a@c.us":[{"resultIndex":0,"status":"success"}],"b@c.us":[]}`,
	} {
		t.Run(id, func(t *testing.T) {
			request(t, "POST", root, `{"id":"`+id+`","name":"Messages","assignedDeviceId":"a","whatsappNumber":"123@c.us","status":"running","runToken":"r","contactResults":{"a@c.us":[{"status":"pending"}]}}`, 200, "0")
			request(t, "POST", root+"/"+id+"/progress", `{"deviceId":"a","runToken":"r","contactResults":`+results+`}`, 400, "400")
		})
	}
	late := strings.Replace(schedule("late"), due, time.Now().UTC().Add(-4*time.Hour).Format(time.RFC3339), 1)
	call("POST", root, late, 200, "0")
	call("POST", root+"/late/resume", a, 409, "SCHEDULE_MISSED", `"status":"paused"`)
	call("POST", root+"/late/resume", a, 409, "CAMPAIGN_CHANGED")
	call("POST", root+"/late/resume", `{"deviceId":"a","runToken":"confirmed","expectedControlVersion":2}`, 200, "0", `"runActive":true`)
	call("POST", root+"/late/resume", a, 409, "CAMPAIGN_CHANGED", `"runActive":false`)
	call("POST", root+"/move/claim", b, 409, "NOT_ASSIGNED_DEVICE", `"runActive":false`)
	call("POST", root+"/move/transfer", b, 200, "0", `"assignedDeviceId":"b"`, `"controlVersion":2`)
	call("POST", root+"/move/cancel", a, 409, "CAMPAIGN_CHANGED")
	patch := fmt.Sprintf(`{"deviceId":"b","scheduledAt":%q,"expectedControlVersion":2}`, time.Now().UTC().Add(time.Hour).Format(time.RFC3339))
	call("PATCH", root+"/move", patch, 200, "0", `"controlVersion":3`)
	call("POST", root+"/move/claim", b, 409, "CAMPAIGN_CHANGED")
	call("POST", root+"/move/claim", `{"deviceId":"b","runToken":"first","expectedControlVersion":3}`, 409, "NOT_DUE_YET")
	call("POST", root+"/move/cancel", `{"deviceId":"a","expectedControlVersion":3}`, 200, "0", `"status":"cancelled"`)
	call("POST", root+"/finish/claim", a, 200, "0", `"runActive":true`)
	call("POST", root+"/finish/cancel", b, 409, "CAMPAIGN_ALREADY_RUNNING")
	call("POST", root+"/finish/progress", `{"deviceId":"a","runToken":"first","contactResults":[{"contactId":"a@c.us","status":"success","resultIndex":0}]}`, 200, "0", `"successCount":1`, `"progressVersion":1`)
	call("POST", root+"/finish/request-cancel", `{"deviceId":"b","expectedControlVersion":2}`, 200, "0", `"cancelRequested":true`)
	call("POST", root+"/finish/request-cancel", `{"deviceId":"b","force":true}`, 400, "400")
	call("POST", root+"/finish/request-cancel", `{"deviceId":"b","force":true,"expectedControlVersion":2}`, 409, "CAMPAIGN_CHANGED")
	call("POST", root+"/finish/request-cancel", `{"deviceId":"b","force":true,"expectedControlVersion":3}`, 200, "0", `"forceCancelled":true`)
	call("POST", root+"/finish/progress", a, 200, "0", `"cancelRequested":true`, `"runActive":false`)
	call("POST", root+"/stop/claim", a, 200, "0")
	call("POST", root+"/stop/request-cancel", `{"deviceId":"b","expectedControlVersion":2}`, 200, "0")
	call("POST", root+"/stop/claim", a, 409, "CANCEL_REQUESTED", `"status":"running"`, `"cancelRequested":true`, `"controlVersion":3`)
	call("POST", root+"/stop/claim", `{"deviceId":"a","runToken":"other","expectedControlVersion":1}`, 409, "CAMPAIGN_ALREADY_RUNNING")
	call("POST", root+"/stop/claim", `{"deviceId":"a","runToken":"first","expectedControlVersion":999}`, 409, "CAMPAIGN_CHANGED")
	call("POST", root+"/stop/resume", `{"deviceId":"a","runToken":"other","expectedControlVersion":1}`, 409, "CAMPAIGN_CHANGED", `"status":"running"`)
	call("POST", root+"/stop/resume", a, 409, "CANCEL_REQUESTED", `"status":"running"`, `"runActive":false`)
	call("POST", root+"/stop/release", `{"deviceId":"a","runToken":"first","status":"cancelled"}`, 200, "0", `"status":"cancelled"`)
	old := `{"id":"finish","name":"Old","version":99,"status":"scheduled"}`
	call("POST", syncPath, `{"campaigns":[`+old+`]}`, 200, "0", `"finish":"unchanged"`)
	call("PUT", syncPath+"/finish", old, 200, "0", `"finish":"unchanged"`)
	call("PATCH", root+"/finish", `{"status":"scheduled"}`, 409, "CAMPAIGN_CHANGED")
	call("GET", root+"/finish", "", 200, "0", `"status":"cancelled"`, `"version":1`)
	call("DELETE", root+"/finish?deviceId=b", "", 200, "0")
	call("GET", root+"/finish", "", 404, "404")
	call("PATCH", root+"/finish", old, 404, "404")
	call("POST", root, old, 200, "0", `"deleted":true`)
	call("GET", syncPath, "", 200, "0", `"deleted":true`)
	call("GET", root+"/finish?deviceId=b", "", 410, "CAMPAIGN_DELETED")
	call("POST", root, schedule("finish"), 410, "CAMPAIGN_DELETED")
	call("PATCH", root+"/finish", patch, 410, "CAMPAIGN_DELETED")
	call("POST", root+"/finish/progress", a, 410, "CAMPAIGN_DELETED")
	call("DELETE", root+"/unknown?deviceId=a", "", 200, "0")
	call("POST", root, schedule("unknown"), 410, "CAMPAIGN_DELETED")
	legacy := `{"id":"legacy","name":"Earlier","status":"paused"}`
	call("POST", root, legacy, 200, "0")
	call("PATCH", root+"/legacy", `{"name":"Renamed"}`, 200, "0", `"name":"Renamed"`)
	call("POST", root+"/legacy/resume", a, 409, "CAMPAIGN_CHANGED")
	call("POST", root+"/legacy/resume", `{"deviceId":"a","runToken":"go","expectedControlVersion":0}`, 409, "LEGACY_CAMPAIGN_UNSUPPORTED")
	call("POST", root+"/legacy/resume", `{"deviceId":"a","runToken":"go","adopt":true,"expectedControlVersion":0}`, 200, "0", `"runActive":true`)
	call("POST", root, strings.Replace(legacy, "legacy", "old-free", 1), 200, "0")
	ended := time.Now().Add(-time.Hour)
	if err := db.Model(sub).Updates(map[string]any{"trial_ends_at": ended, "current_period_end": ended}).Error; err != nil {
		t.Fatal(err)
	}
	for _, actor = range []string{member, visitor} {
		call("GET", root+"?deviceId=a", "", 402, refused)
		call("POST", root, schedule("another"), 402, refused)
		call("PATCH", root+"/free", patch, 402, refused)
		for _, action := range []string{"transfer", "request-cancel", "claim", "resume", "progress", "release", "cancel"} {
			call("POST", root+"/free/"+action, b, 402, refused)
		}
		call("DELETE", root+"/free?deviceId=b&unstartedOnly=true", "", 402, refused)
		call("DELETE", root+"/free?deviceId=b", "", 402, refused)
		call("DELETE", root+"/free", "", 402, refused)
	}
	actor = member
	call("DELETE", root+"/free-unseen"+replace, "", 200, "0")
	call("POST", root+"/free-unseen/claim", a, 410, "CAMPAIGN_DELETED")
	for _, id := range []string{"old-free", "unseen-free"} {
		call("DELETE", root+"/"+id+"?deviceId=a", "", 200, "0")
		call("POST", root+"/"+id+"/claim", a, 410, "CAMPAIGN_DELETED")
	}
	call("POST", root+"/free/claim", a, 200, "0", `"runActive":true`)
	call("POST", root+"/free/resume", `{"deviceId":"a","runToken":"next","expectedControlVersion":2}`, 200, "0", `"runActive":true`)
	call("POST", root+"/free/progress", `{"deviceId":"a","runToken":"next","contactResults":[{"contactId":"a@c.us","status":"success","messageId":"one","ackStatus":"read"}]}`, 200, "0", `"successCount":1`, `"progressVersion":1`)
	call("POST", root+"/free/release", `{"deviceId":"a","runToken":"next","status":"paused"}`, 200, "0", `"controlVersion":4`)
	call("POST", root+"/free/cancel", `{"deviceId":"a","expectedControlVersion":4}`, 200, "0", `"status":"cancelled"`)
	call("DELETE", root+"/free?deviceId=a", "", 200, "0")
	call("POST", root+"/free/claim", a, 410, "CAMPAIGN_DELETED")
}
