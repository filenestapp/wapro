package extension

import (
	"context"
	"errors"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// Only use an explicitly configured disposable Unix socket and a new random database.
func contactTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("set WAPRO_TEST_MYSQL_SOCKET to a disposable MySQL socket")
	}
	info, err := os.Stat(socket)
	if err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Fatal("expected a Unix socket")
	}
	connect := func(schema string) *gorm.DB {
		db, err := gorm.Open(mysql.Open("root@unix("+socket+")/"+schema+"?parseTime=true&multiStatements=true"), &gorm.Config{Logger: logger.Discard, IgnoreRelationshipsWhenMigrating: true})
		if err != nil {
			t.Fatal(err)
		}
		conn, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		return db
	}
	admin := connect("")
	schema := "contact_test_" + uuid.NewString()
	if err := admin.Exec("CREATE DATABASE `" + schema + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := admin.Exec("DROP DATABASE `" + schema + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := connect(schema)

	return db
}

func TestContactOwnerMigrationMySQL(t *testing.T) {
	db := contactTestDB(t)
	sql, err := os.ReadFile("../../../../migrations/20261220_001_contact_owner_identity_mysql.sql")
	if err != nil {
		t.Fatal(err)
	}
	// Session variables and temporary tables must use the same connection.
	err = db.Connection(func(db *gorm.DB) error {
		db = db.Session(&gorm.Session{NewDB: true})
		exec := func(q string) {
			t.Helper()
			if err := db.Exec(q).Error; err != nil {
				t.Fatal(err)
			}
		}
		exec("CREATE TABLE cloud_contacts (id INT PRIMARY KEY,tenant_id INT,user_id INT,contact_external_id VARCHAR(191),KEY lookup_external (contact_external_id))")
		exec("INSERT INTO cloud_contacts VALUES (1,1,1,'a'),(2,1,1,'a')")
		if db.Exec(string(sql)).Error == nil {
			t.Fatal("duplicate preflight passed")
		}
		exec("DROP TEMPORARY TABLE contact_identity_preflight")
		exec("UPDATE cloud_contacts SET contact_external_id='b' WHERE id=2")
		exec("ALTER TABLE cloud_contacts ADD UNIQUE KEY old_global(contact_external_id)")
		exec(string(sql))
		exec("INSERT INTO cloud_contacts VALUES (3,2,2,'a'),(4,1,3,'a')")
		exec(string(sql))
		if db.Exec("INSERT INTO cloud_contacts VALUES (5,1,1,'a')").Error == nil {
			t.Fatal("duplicate allowed")
		}
		exec("ALTER TABLE cloud_contacts DROP INDEX uq_cloud_contacts_owner_external")
		exec(string(sql))
		var count int64
		if err := db.Table("cloud_contacts").Count(&count).Error; err != nil || count != 4 {
			t.Fatalf("row count %d, error %v", count, err)
		}
		if db.Exec("INSERT INTO cloud_contacts VALUES (6,1,1,'a')").Error == nil {
			t.Fatal("missing baseline uniqueness")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestContactOwnerSyncMySQL(t *testing.T) {
	db := contactTestDB(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(db.AutoMigrate(&models.CloudContact{}, &models.CloudContactMapping{}))
	check(db.Exec("CREATE TABLE users(id BIGINT PRIMARY KEY, tenant_id BIGINT)").Error)
	check(db.Exec("INSERT INTO users VALUES (1,1),(2,1),(3,2)").Error)
	owner := func(id, tenant uint) *models.User {
		return &models.User{BaseModel: models.BaseModel{ID: id}, TenantID: tenant}
	}
	u := owner(1, 1)
	repo := repositories.NewCloudContactRepository(db)
	service := services.NewCloudContactService(repo)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	key := "123@lid"
	input := services.CreateContactInput{ExternalID: key, ContactInfo: map[string]any{"duplicateIds": []string{"456@c.us"}}, CustomData: map[string]any{"note": "private"}, IsActive: true}
	start := make(chan struct{})
	replies := make(chan error, 12)
	for i := 0; i < 12; i++ {
		go func() {
			<-start
			_, err := service.CreateContactByUser(ctx, u, input)
			replies <- err
		}()
	}
	close(start)
	for i := 0; i < 12; i++ {
		check(<-replies)
	}
	c, err := service.GetContactByUser(ctx, u, "456@c.us")
	check(err)
	if c.Version != 1 || c.ContactExternalID != key {
		t.Fatal("non-idempotent create")
	}
	if _, err = service.CreateContactByUser(ctx, owner(1, 2), input); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("invalid owner accepted")
	}
	for _, other := range []*models.User{owner(2, 1), owner(3, 2)} {
		if _, err = service.GetContactByUser(ctx, other, "456@c.us"); !errors.Is(err, services.ErrCloudContactNotFound) {
			t.Fatal("foreign alias")
		}
		separate, err := service.CreateContactByUser(ctx, other, services.CreateContactInput{ExternalID: key})
		check(err)
		if separate.ID == c.ID || separate.UserID != other.ID || separate.TenantID != other.TenantID {
			t.Fatal("shared record")
		}
	}
	sync := func(items ...services.CloudContactUpsert) services.CloudContactSyncResult {
		t.Helper()
		result, err := service.PushByUser(ctx, u, items)
		check(err)
		return result
	}
	result := sync(services.CloudContactUpsert{ID: key, Version: 2, IsActive: true}, services.CloudContactUpsert{ID: key, Version: 2}, services.CloudContactUpsert{ID: key, Version: 1})
	if len(result.Synced) != 1 || len(result.Conflicts) != 1 || result.Conflicts[0].Version != 2 {
		t.Fatal("unexpected replay")
	}
	check(service.DeleteContactByUser(ctx, u, key))
	check(service.DeleteContactByUser(ctx, u, key))
	if _, err = service.GetContactByUser(ctx, u, "456@c.us"); !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatal("stale mapping")
	}
	result = sync(services.CloudContactUpsert{ID: key, Version: 4, UpdatedAt: time.Now().Add(time.Hour)}, services.CloudContactUpsert{ID: "later@lid", Version: 1})
	if len(result.Synced) != 1 || result.Synced[0].ID != "later@lid" || len(result.Conflicts) != 1 || !result.Conflicts[0].Deleted || result.Conflicts[0].Version != 3 {
		t.Fatal("automatic restore or partial batch")
	}
	check(db.Exec("CREATE TRIGGER reject_mapping BEFORE INSERT ON cloud_contact_mappings FOR EACH ROW BEGIN IF NEW.lookup_value='bad@lid' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='mapping failure'; END IF; END").Error)
	failed, err := service.PushByUser(ctx, u, []services.CloudContactUpsert{{ID: "first@lid"}, {ID: "bad@lid"}})
	if err == nil || len(failed.Synced) > 0 {
		t.Fatal("expected rollback")
	}
	var count int64
	for _, table := range []string{"cloud_contacts", "cloud_contact_mappings"} {
		check(db.Table(table).Where("contact_external_id IN ?", []string{"first@lid", "bad@lid"}).Count(&count).Error)
		if count != 0 {
			t.Fatal("partial transaction in " + table)
		}
	}
	tr := i18n.NewManager("en")
	h, sh := NewContactHandler(service, tr), NewContactSyncHandler(service, tr)
	request := func(handler gin.HandlerFunc, method, body string, status int) string {
		t.Helper()
		rec := httptest.NewRecorder()
		gc, _ := gin.CreateTestContext(rec)
		gc.Set(string(middleware.UserContextKey), u)
		gc.Set(string(middleware.TenantContextKey), &models.Tenant{BaseModel: models.BaseModel{ID: 1}})
		gc.Request = httptest.NewRequest(method, "/", strings.NewReader(body))
		gc.Params = gin.Params{{Key: "externalId", Value: key}}
		handler(gc)
		if rec.Code != status {
			t.Fatalf("response %d %s", rec.Code, rec.Body.String())
		}
		return rec.Body.String()
	}
	request(h.Get, "GET", "", 404)
	request(h.CreateByUser, "POST", `{"id":"123@lid"}`, 404)
	request(h.SyncByUser, "POST", `{"contacts":[{"id":"123@lid","contactInfo":{"isManual":true}}]}`, 200)
	for _, push := range []gin.HandlerFunc{sh.Push, sh.PushByUser} {
		body := request(push, "POST", `{"contacts":[{"id":"123@lid","updatedAt":"2030-01-01T00:00:00Z","version":9}]}`, 200)
		if !strings.Contains(body, `"deleted":true`) {
			t.Fatal("missing tombstone")
		}
	}
	for _, pull := range []gin.HandlerFunc{sh.Pull, sh.PullByUser} {
		body := request(pull, "GET", "", 200)
		if strings.Count(body, key) != 1 || !strings.Contains(body, `"deleted":true`) {
			t.Fatal("pull leaked or hid rows")
		}
	}
	request(h.Create, "POST", `{"id":"123@lid","contactInfo":{"isManual":true},"isActive":true}`, 200)
	request(h.GetByUser, "GET", "", 200)
	restored, err := service.GetContactByUser(ctx, u, "456@c.us")
	check(err)
	if restored.ID != c.ID || restored.Version != 4 || !strings.Contains(string(restored.CustomData), "private") {
		t.Fatal("incorrect manual restore")
	}
	for i := 0; i < 2; i++ {
		request(h.SyncByUser, "POST", `{"contacts":[{"id":"123@lid","contactInfo":{"name":"restored"}}]}`, 200)
	}
	replay, err := service.GetContactByUser(ctx, u, key)
	check(err)
	if replay.Version != 5 {
		t.Fatal("legacy retry advanced version")
	}
	request(h.Update, "PATCH", `{"contactInfo":{"duplicateIds":["789@c.us"]}}`, 200)
	if _, err = service.GetContactByUser(ctx, u, "456@c.us"); !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatal("alias not removed")
	}
	request(h.Delete, "DELETE", "", 200)
	other, err := service.GetContactByUser(ctx, owner(2, 1), key)
	check(err)
	if other.Version != 1 || other.IsDeleted || strings.Contains(string(other.CustomData), "private") {
		t.Fatal("other seat modified")
	}
}
