package extension

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type storedActions struct {
	repositories.CloudActionRepository
	ids []string
}

func (s *storedActions) FindByUserIDAndActionID(context.Context, uint, string) (*models.CloudAction, error) {
	return nil, gorm.ErrRecordNotFound
}

func (s *storedActions) Create(_ context.Context, action *models.CloudAction) error {
	s.ids = append(s.ids, action.ActionID)
	return nil
}

type storedPlugins struct {
	repositories.CloudPluginRepository
	ids []string
}

func (s *storedPlugins) FindByUserIDAndPluginID(context.Context, uint, string) (*models.CloudPlugin, error) {
	return nil, gorm.ErrRecordNotFound
}

func (s *storedPlugins) Create(_ context.Context, plugin *models.CloudPlugin) error {
	s.ids = append(s.ids, plugin.PluginID)
	return nil
}

func pushSyncRecords(t *testing.T, push gin.HandlerFunc, body string) (synced, rejected []string) {
	t.Helper()
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Set(string(middleware.UserContextKey), &models.User{})
	c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
	push(c)
	var answer struct {
		Data struct {
			Synced []struct {
				ID string `json:"id"`
			} `json:"synced"`
			Rejected []string `json:"rejected"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil || rec.Code != http.StatusOK || answer.Data.Rejected == nil {
		t.Fatalf("%d %s %v", rec.Code, rec.Body.String(), err)
	}
	for _, item := range answer.Data.Synced {
		synced = append(synced, item.ID)
	}
	return synced, answer.Data.Rejected
}

func expectIDs(t *testing.T, what string, got []string, want ...string) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s: got %q, want %q", what, got, want)
	}
}

func TestOneInvalidFlowDoesNotStopTheOthers(t *testing.T) {
	store := &storedActions{}
	handler := NewActionSyncHandler(services.NewCloudActionService(store), i18n.NewManager("en"))
	const at = `"updatedAt":"2026-12-24T08:00:00.123Z","version":1`
	synced, rejected := pushSyncRecords(t, handler.PushByUser, `{"actions":[
		{"id":"no-name","name":" ",`+at+`},
		{"id":"bare","name":"No icon, label or description",`+at+`},
		{"id":"long","name":"`+strings.Repeat("n", 101)+`",`+at+`},
		{"id":"bad-time","name":"a","updatedAt":"yesterday","version":1},
		{"id":"no-time","name":"a","version":1},
		{"id":"late","name":"a","updatedAt":"9999-12-31T23:59:59.9999Z","version":1},
		{"id":"early","name":"a","updatedAt":"0999-12-31T00:00:00Z","version":1},
		{"id":"last-year","name":"a","updatedAt":"9998-12-31T23:59:59.9999Z","version":1},
		{"id":"bad-type","name":"a","priority":"high",`+at+`},
		{"id":7,"name":"a",`+at+`},
		{"id":"chars","name":"`+strings.Repeat("名", 100)+`",`+at+`}]}`)
	expectIDs(t, "synced", synced, "bare", "last-year", "chars")
	expectIDs(t, "stored", store.ids, "bare", "last-year", "chars")
	expectIDs(t, "rejected", rejected, "no-name", "long", "no-time", "late", "early", "bad-time", "bad-type", "")
}

func TestOneInvalidPluginDoesNotStopTheOthers(t *testing.T) {
	store := &storedPlugins{}
	handler := NewPluginSyncHandler(services.NewCloudPluginService(store), i18n.NewManager("en"))
	record := func(id, name, action, scope, position string) string {
		fields, _ := json.Marshal(map[string]any{"id": id, "name": name, "actionId": action, "scope": scope, "position": position,
			"version": 1, "updatedAt": "2026-12-24T08:00:00Z"})
		return string(fields)
	}
	synced, rejected := pushSyncRecords(t, handler.PushByUser, `{"plugins":[`+strings.Join([]string{
		record("no-name", "", "act", "all", "below-name"),
		record("no-action", "a", "", "all", "below-name"),
		record("no-icon", "a", "act", "all", "below-name"),
		record("bad-scope", "a", "act", "some", "below-name"),
		record("bad-position", "a", "act", "all", "above"),
		record("long-action", "a", strings.Repeat("a", 41), "all", "below-name"),
		strings.Replace(record("late", "a", "act", "all", "below-name"), "2026-12-24T08:00:00Z", "9999-12-31T23:59:59.9999Z", 1),
		record("last", "a", "act", "group", "right-of-name"),
	}, ",")+`]}`)
	expectIDs(t, "synced", synced, "no-icon", "last")
	expectIDs(t, "stored", store.ids, "no-icon", "last")
	expectIDs(t, "rejected", rejected, "no-name", "no-action", "bad-scope", "bad-position", "long-action", "late")
}
