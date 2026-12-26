package admin

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// What the portal does with the records that devices sync: search, create, edit and delete.
func TestSyncedRecordsMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.User{}, &models.Tenant{}, &models.CloudContact{}, &models.CloudContactMapping{}, &models.CloudCallLog{},
		&models.CloudMessage{}, &models.CloudTodo{}, &models.CloudCustomTag{}, &models.CloudTimeBasedReply{}, &models.CloudCampaign{},
		&models.CloudKnowledgeEntry{}, &models.CloudAction{}, &models.Setting{}); err != nil {
		t.Fatal(err)
	}
	insert := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	past := time.Now().UTC().Add(-time.Hour).Truncate(time.Millisecond)
	for id := uint(1); id <= 2; id++ { // workspace 1 has user 1, workspace 2 has user 2
		key := fmt.Sprint(id)
		base := models.BaseModel{ID: id}
		insert(&models.Tenant{BaseModel: base, Code: key, ExternalID: key, Name: key})
		insert(&models.User{BaseModel: base, TenantID: id, ExternalID: key, Email: key + "@example.test"})
		insert(&models.CloudMessage{BaseModel: base, TenantID: id, UserID: id, MessageID: key, Template: "Spring offer", DataUpdatedAt: past, Version: 3})
		insert(&models.CloudTodo{BaseModel: base, TenantID: id, UserID: id, TodoID: key, Title: "Spring offer", DataUpdatedAt: past, Version: 3})
		insert(&models.CloudCustomTag{BaseModel: base, TenantID: id, UserID: id, TagID: key, Name: "Spring offer", DataUpdatedAt: past, Version: 3})
		insert(&models.CloudTimeBasedReply{BaseModel: base, TenantID: id, UserID: id, ReplyID: key, Name: "Spring offer", DataUpdatedAt: past, Version: 3})
		insert(&models.CloudCampaign{BaseModel: base, TenantID: id, UserID: id, CampaignID: key, Name: "Spring offer", DataUpdatedAt: past, Version: 3})
		insert(&models.Setting{ID: id, TenantID: id, UserID: id, Key: "spring" + key})
	}

	translator := i18n.NewManager("en")
	for locale, texts := range i18n.DefaultLocales() {
		translator.LoadLocale(locale, texts)
	}
	tagRepo := repositories.NewCloudCustomTagRepository(db)
	replyRepo := repositories.NewCloudTimeBasedReplyRepository(db)
	messages := NewAdminMessageHandler(services.NewAdminMessageService(repositories.NewAdminMessageRepository(db)), translator)
	todos := NewAdminTodoHandler(services.NewAdminTodoService(repositories.NewAdminTodoRepository(db)), translator)
	tags := NewAdminCloudCustomTagHandler(services.NewAdminCloudCustomTagService(tagRepo), translator)
	replies := NewAdminCloudTimeBasedReplyHandler(services.NewAdminCloudTimeBasedReplyService(replyRepo), translator)
	campaigns := NewAdminCampaignHandler(services.NewAdminCampaignService(repositories.NewAdminCampaignRepository(db)), translator)
	settings := NewAdminSettingHandler(services.NewAdminSettingService(repositories.NewAdminSettingRepository(db)), translator)
	calls := NewAdminCallLogHandler(services.NewAdminCallLogService(repositories.NewAdminCallLogRepository(db)), translator)
	knowledge := NewAdminKnowledgeHandler(db, translator)
	flows := NewAdminCloudActionHandler(db, services.NewCloudActionService(repositories.NewCloudActionRepository(db)), translator)
	contacts := NewAdminContactHandler(services.NewAdminContactService(db, repositories.NewCloudContactRepository(db)), translator)

	first := uint(1)
	workspace := &models.AdminUser{TenantID: &first, Role: "admin"}
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(string(middleware.AdminUserContextKey), workspace)
		c.Set(string(middleware.LocaleContextKey), "zh")
	})
	router.GET("/messages", messages.ListMessages)
	router.GET("/messages/:id", messages.GetMessage)
	router.DELETE("/messages/:id", messages.DeleteMessage)
	router.GET("/todos", todos.ListTodos)
	router.GET("/todos/:id", todos.GetTodo)
	router.DELETE("/todos/:id", todos.DeleteTodo)
	router.GET("/tags", tags.ListCustomTags)
	router.GET("/tags/:id", tags.GetCustomTag)
	router.DELETE("/tags/:id", tags.DeleteCustomTag)
	router.GET("/replies", replies.ListTimeBasedReplies)
	router.GET("/replies/:id", replies.GetTimeBasedReply)
	router.DELETE("/replies/:id", replies.DeleteTimeBasedReply)
	router.GET("/campaigns", campaigns.ListCampaigns)
	router.GET("/campaigns/:id", campaigns.GetCampaign)
	router.DELETE("/campaigns/:id", campaigns.DeleteCampaign)
	router.GET("/settings", settings.ListSettings)
	router.GET("/calls", calls.List)
	router.POST("/knowledge", knowledge.CreateKnowledgeEntry)
	router.PUT("/knowledge/:id", knowledge.UpdateKnowledgeEntry)
	router.DELETE("/knowledge/:id", knowledge.DeleteKnowledgeEntry)
	router.POST("/flows", flows.Create)
	router.GET("/flows/:actionId", flows.Get)
	router.PUT("/flows/:actionId", flows.Update)
	router.DELETE("/flows/:actionId", flows.Delete)
	router.GET("/contacts", contacts.ListContacts)
	router.PUT("/contacts/:id", contacts.UpdateContact)

	send := func(t *testing.T, code int, method, path, body string, data any) string {
		t.Helper()
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		if rec.Code != code {
			t.Fatalf("%s %s: status %d, want %d, body %s", method, path, rec.Code, code, rec.Body)
		}
		if data != nil {
			if err := json.Unmarshal(rec.Body.Bytes(), &struct {
				Data any `json:"data"`
			}{data}); err != nil {
				t.Fatalf("%s %s: %v, body %s", method, path, err, rec.Body)
			}
		}
		return rec.Body.String()
	}

	for path, table := range map[string]string{
		"messages": "cloud_messages", "todos": "cloud_todos", "tags": "cloud_custom_tags",
		"replies": "cloud_time_based_replies", "campaigns": "cloud_campaigns",
	} {
		t.Run(path, func(t *testing.T) {
			var found []struct {
				ID uint `json:"id"`
			}
			// Only the own workspace, also with a search that joins conditions by OR.
			send(t, 200, "GET", "/"+path+"?search=OFFER", "", &found)
			if len(found) != 1 || found[0].ID != 1 {
				t.Fatalf("search found %+v", found)
			}
			send(t, 200, "GET", "/"+path+"?search=winter", "", &found)
			if len(found) != 0 {
				t.Fatalf("search for another text found %+v", found)
			}

			send(t, 403, "DELETE", "/"+path+"/2", "", nil)
			send(t, 200, "DELETE", "/"+path+"/1", "", nil)
			send(t, 200, "GET", "/"+path, "", &found)
			if len(found) != 0 {
				t.Fatalf("still listed after the deletion: %+v", found)
			}
			if body := send(t, 404, "GET", "/"+path+"/1", "", nil); !strings.Contains(body, "未找到") {
				t.Fatalf("no Chinese text: %s", body)
			}
			send(t, 404, "DELETE", "/"+path+"/1", "", nil)

			var rows []struct {
				IsDeleted     bool
				Version       uint
				DataUpdatedAt time.Time
			}
			if err := db.Table(table).Order("id").Find(&rows).Error; err != nil {
				t.Fatal(err)
			}
			if len(rows) != 2 || !rows[0].IsDeleted || rows[0].Version != 4 || !rows[0].DataUpdatedAt.After(past) {
				t.Fatalf("devices cannot see the deletion: %+v", rows)
			}
			if rows[1].IsDeleted || rows[1].Version != 3 || !rows[1].DataUpdatedAt.Equal(past) {
				t.Fatalf("the other workspace changed: %+v", rows[1])
			}
		})
	}

	// The deletions above, seen by a device that still has its copy with version 3.
	owner := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, ExternalID: "1"}
	t.Run("a deleted timed reply does not come back from a device", func(t *testing.T) {
		device := services.NewCloudTimeBasedReplyService(replyRepo)
		listed := func() services.TimeBasedReplyEntryDTO {
			t.Helper()
			items, err := device.ListEntriesByUser(t.Context(), owner)
			if err != nil || len(items) != 1 {
				t.Fatalf("listed %+v, %v", items, err)
			}
			return items[0]
		}
		if reply := listed(); !reply.Deleted || reply.Version != 4 {
			t.Fatalf("the device does not see the deletion: %+v", reply)
		}
		// Deleted on the device too: no new version, which a later edit could not reach.
		if err := device.DeleteEntryByUser(t.Context(), owner, "1"); err != nil {
			t.Fatal(err)
		}
		copyOf := services.TimeBasedReplyEntryInput{ID: "1", Name: "Old", StartTime: "09:00", EndTime: "18:00", Message: "Hi", Version: 3}
		answer, err := device.UpsertEntryByUser(t.Context(), owner, copyOf)
		if err != nil || !answer.Deleted || answer.Version != 4 || !listed().Deleted {
			t.Fatalf("the old copy brought it back: %+v, %v", answer, err)
		}

		edited := copyOf
		edited.Name, edited.Version = "Edited", 4
		answer, err = device.UpsertEntryByUser(t.Context(), owner, edited)
		if err != nil || answer.Deleted || answer.Name != "Edited" || listed().Deleted {
			t.Fatalf("the edit of the user is lost: %+v, %v", answer, err)
		}
		if answer.Version != 5 {
			t.Fatalf("the edit has version %d", answer.Version)
		}
		// Another device edits its older copy. The version must not go down, and only an edit raises it.
		for i, want := range []uint{6, 6} {
			edited.Name, edited.Version = "By another device", 2
			if answer, err = device.UpsertEntryByUser(t.Context(), owner, edited); err != nil || answer.Version != want || answer.Name != edited.Name {
				t.Fatalf("upload %d gives %+v, %v", i, answer, err)
			}
		}
		created := copyOf
		created.ID, created.Version = "new", 0
		if answer, err = device.UpsertEntryByUser(t.Context(), owner, created); err != nil || answer.Deleted {
			t.Fatalf("the new reply is lost: %+v, %v", answer, err)
		}
	})

	t.Run("a deleted campaign does not come back from a device", func(t *testing.T) {
		device := services.NewCloudCampaignService(repositories.NewCloudCampaignRepository(db))
		// A device that sends raises the version with every contact.
		copyOf := services.CloudCampaignDTO{ID: "1", Name: "Spring offer", Status: "scheduled", Version: 30}
		results, err := device.PushByUser(t.Context(), owner, []services.CloudCampaignUpsert{copyOf})
		if err != nil || results["1"] != "deleted" {
			t.Fatalf("push: %v, %v", results, err)
		}
		if created, err := device.CreateByUser(t.Context(), owner, copyOf); err != nil || !created.Deleted {
			t.Fatalf("create: %+v, %v", created, err)
		}
		if updated, err := device.UpdateByUser(t.Context(), owner, "1", copyOf); err != nil || updated != nil {
			t.Fatalf("update: %+v, %v", updated, err)
		}
		items, err := device.PullByUser(t.Context(), owner, past)
		if err != nil || len(items) != 1 || !items[0].Deleted || items[0].Version != 4 {
			t.Fatalf("the device does not see the deletion: %+v, %v", items, err)
		}

		copyOf.ID = "new"
		if results, err = device.PushByUser(t.Context(), owner, []services.CloudCampaignUpsert{copyOf}); err != nil || results["new"] != "ok" {
			t.Fatalf("a new campaign: %v, %v", results, err)
		}
	})

	t.Run("a campaign that is deleted while a device writes stays deleted", func(t *testing.T) {
		repo := repositories.NewCloudCampaignRepository(db)
		row, err := repo.FindByUserIDAndExternalID(t.Context(), owner.TenantID, owner.ID, "new")
		if err != nil {
			t.Fatal(err)
		}
		// The same values again are no error.
		for range 2 {
			if err := repo.Update(t.Context(), row); err != nil {
				t.Fatal(err)
			}
		}
		if err := db.Model(&models.CloudCampaign{}).Where("id = ?", row.ID).Update("is_deleted", true).Error; err != nil {
			t.Fatal(err)
		}
		row.Status = "running"
		if err := repo.Update(t.Context(), row); !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("update: %v", err)
		}
		if saved, err := repo.FindByExternalID(t.Context(), 1, owner.ID, "new"); err != nil || !saved.IsDeleted || saved.Status == "running" {
			t.Fatalf("saved %+v, %v", saved, err)
		}
	})

	t.Run("settings", func(t *testing.T) {
		var found []struct {
			Key string `json:"key"`
		}
		send(t, 200, "GET", "/settings?search=SPRING", "", &found)
		if len(found) != 1 || found[0].Key != "spring1" {
			t.Fatalf("search found %+v", found)
		}
	})

	t.Run("knowledge", func(t *testing.T) {
		send(t, 400, "POST", "/knowledge", `{"title":"Q","answer":"A"}`, nil)
		unknown := send(t, 400, "POST", "/knowledge", `{"userId":9,"title":"Q","answer":"A"}`, nil)
		if other := send(t, 400, "POST", "/knowledge", `{"userId":2,"title":"Q","answer":"A"}`, nil); other != unknown {
			t.Fatalf("different answers: %s and %s", unknown, other)
		}

		var entry models.CloudKnowledgeEntry
		send(t, 200, "POST", "/knowledge", `{"userId":1,"title":"Q","answer":"A","tags":["vip"," vip ",""]}`, &entry)
		send(t, 200, "POST", "/knowledge", `{"userId":1,"title":"Q2","answer":"A2"}`, nil)
		if entry.TenantID != 1 || entry.UserID != 1 || entry.EntryID == "" || string(entry.Tags) != `["vip"]` {
			t.Fatalf("created %+v", entry)
		}

		device := services.NewCloudKnowledgeService(repositories.NewCloudKnowledgeRepository(db))
		pull := func(since time.Time) services.CloudKnowledgeDTO {
			t.Helper()
			items, err := device.PullByUser(t.Context(), &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1}, since)
			if err != nil {
				t.Fatal(err)
			}
			for _, item := range items {
				if item.ID == entry.EntryID {
					return item
				}
			}
			t.Fatalf("the device does not get the change: %+v", items)
			return services.CloudKnowledgeDTO{}
		}
		item := pull(past)
		path := fmt.Sprintf("/knowledge/%d", entry.ID)
		for _, step := range []struct {
			method, body, title, tags string
			deleted                   bool
		}{
			{"PUT", `{"title":"New"}`, "New", "[vip]", false},
			{"PUT", `{"tags":["a","b"]}`, "New", "[a b]", false},
			{"PUT", `{"tags":[]}`, "New", "[]", false},
			{"DELETE", "", "New", "[]", true},
		} {
			time.Sleep(2 * time.Millisecond)
			send(t, 200, step.method, path, step.body, nil)
			next := pull(item.UpdatedAt)
			if next.Version != item.Version+1 || next.Payload["title"] != step.title || fmt.Sprint(next.Payload["tags"]) != step.tags || next.Deleted != step.deleted {
				t.Fatalf("%s %s: the device gets %+v", step.method, step.body, next)
			}
			item = next
		}
	})

	t.Run("flows", func(t *testing.T) {
		for _, config := range []string{`{bad`, `[1]`, `"text"`, `{} {}`} {
			body, _ := json.Marshal(map[string]string{"id": "f", "name": "Flow", "action": config})
			if text := send(t, 400, "POST", "/flows?userId=1", string(body), nil); !strings.Contains(text, "JSON 对象") {
				t.Fatalf("config %s: %s", config, text)
			}
		}
		send(t, 200, "POST", "/flows?userId=1", `{"id":"f","name":"Flow","label":"L","icon":"Zap","description":"D","action":"{\"a\":1}"}`, nil)
		send(t, 400, "PUT", "/flows/f?userId=1", `{"action":"{bad"}`, nil)
		send(t, 400, "PUT", "/flows/f?userId=1", `{"name":" "}`, nil)

		var flow adminCloudActionResponse
		send(t, 200, "PUT", "/flows/f?userId=1", `{"label":"","description":"","version":1}`, &flow)
		if flow.Label != "" || flow.Description != "" || flow.Icon != "Zap" || flow.Name != "Flow" || flow.Action != `{"a":1}` {
			t.Fatalf("the edit gives %+v", flow)
		}
		if flow.Version != 2 {
			t.Fatalf("devices ignore version %d", flow.Version)
		}
		send(t, 200, "GET", "/flows/f?userId=1", "", nil)
		send(t, 200, "DELETE", "/flows/f?userId=1", "", nil)
		for method, body := range map[string]string{"GET": "", "PUT": `{"name":"Again"}`, "DELETE": ""} {
			send(t, 404, method, "/flows/f?userId=1", body, nil)
		}
	})

	t.Run("calls", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Second)
		for i, call := range []models.CloudCallLog{
			{CallID: "old", TenantID: 1, UserID: 1, Remote: "6582015120@c.us", RemotePhone: "6582015120", Timestamp: now.Add(-2 * time.Hour)},
			{CallID: "new", TenantID: 1, UserID: 1, Remote: "77@lid", RemotePhone: "8613800001111", Timestamp: now},
			{CallID: "middle", TenantID: 1, UserID: 1, Remote: "65820151209@c.us", RemotePhone: "65820151209", Timestamp: now.Add(-time.Hour)},
			{CallID: "other", TenantID: 2, UserID: 2, Remote: "6582015120@c.us", RemotePhone: "6582015120", Timestamp: now},
		} {
			call.DataUpdatedAt = now
			call.ID = uint(i + 1)
			insert(&call)
		}
		for search, want := range map[string]string{
			"":                "new middle old",
			"8201":            "middle old",
			"+65 8201":        "middle old",
			"6582015120":      "old", // the whole number, not the longer one that contains it
			"0000":            "new",
			"9999":            "",
			"6582015120@c.us": "old",
		} {
			var found []struct {
				CallID string `json:"callId"`
			}
			send(t, 200, "GET", "/calls?search="+url.QueryEscape(search), "", &found)
			ids := make([]string, len(found))
			for i := range found {
				ids[i] = found[i].CallID
			}
			if got := strings.Join(ids, " "); got != want {
				t.Errorf("search %q: %q, want %q", search, got, want)
			}
		}
	})

	t.Run("contacts", func(t *testing.T) {
		image := `{"preview":{"id":"m1","t":1700000000,"body":"","type":"image"}}`
		custom := `{"customTags":["VIP","Lead"],"notes":"Calls back","email":"old@example.test","lastMessage":{"id":"m0","body":"older text","type":"chat"},"other":1}`
		insert(&models.CloudContact{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, UserID: 1, ContactExternalID: "5@c.us", DisplayName: "Ann", IsActive: true,
			ContactInfo: datatypes.JSON(image), CustomData: datatypes.JSON(custom), DataUpdatedAt: past, Version: 1})
		var found []services.AdminContactContact
		send(t, 200, "GET", "/contacts", "", &found)
		if len(found) != 1 || found[0].Tags != "VIP, Lead" || found[0].Notes != "Calls back" || found[0].Email != "old@example.test" || found[0].LastMessage != "" || found[0].LastMessageType != "image" {
			t.Fatalf("contacts %+v", found)
		}

		var edited services.AdminContactContact
		send(t, 200, "PUT", "/contacts/1", `{"displayName":"Ann B"}`, &edited)
		if edited.Tags != "VIP, Lead" || edited.Notes != "Calls back" || edited.Email != "old@example.test" || edited.DisplayName != "Ann B" {
			t.Fatalf("a missing field changed: %+v", edited)
		}
		send(t, 200, "PUT", "/contacts/1", `{"tags":"VIP, New","notes":"","email":"new@example.test"}`, &edited)
		if edited.Tags != "VIP, New" || edited.Notes != "" || edited.Email != "new@example.test" {
			t.Fatalf("edited %+v", edited)
		}
		var saved models.CloudContact
		if err := db.First(&saved, 1).Error; err != nil {
			t.Fatal(err)
		}
		var data map[string]any
		if err := json.Unmarshal(saved.CustomData, &data); err != nil {
			t.Fatal(err)
		}
		if fmt.Sprint(data["customTags"]) != "[VIP New]" || data["notes"] != "" || data["email"] != "new@example.test" || data["other"] != float64(1) {
			t.Fatalf("devices get %v", data)
		}
		send(t, 200, "PUT", "/contacts/1", `{"email":""}`, nil)
		send(t, 200, "GET", "/contacts", "", &found)
		if len(found) != 1 || found[0].Email != "" || found[0].Tags != "VIP, New" {
			t.Fatalf("cleared email %+v", found)
		}
	})
}
