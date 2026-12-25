package extension

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"slices"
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
	result := sync(services.CloudContactUpsert{ID: key, Version: 2, IsActive: true}, services.CloudContactUpsert{ID: key, Version: 2, IsActive: true, CustomData: map[string]any{"note": "private"}}, services.CloudContactUpsert{ID: key, Version: 1})
	if len(result.Synced) != 1 || len(result.Conflicts) != 1 || result.Conflicts[0].Version != 2 {
		t.Fatal("unexpected replay")
	}
	check(service.DeleteContactByUser(ctx, u, key))
	check(service.DeleteContactByUser(ctx, u, key))
	if _, err = service.GetContactByUser(ctx, u, "456@c.us"); !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatal("stale mapping")
	}
	result = sync(services.CloudContactUpsert{ID: key, Version: 4, UpdatedAt: time.Now().Add(time.Hour)}, services.CloudContactUpsert{ID: "later@lid", Version: 1})
	if len(result.Synced) != 1 || result.Synced[0].ID != "later@lid" || len(result.Conflicts) != 1 || !result.Conflicts[0].Deleted || result.Conflicts[0].Version != 5 {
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
	request(h.GetByUser, "GET", "", 404)
	request(h.CreateByUser, "POST", `{"id":"123@lid"}`, 404)
	body := request(sh.PushByUser, "POST", `{"contacts":[{"id":"123@lid","updatedAt":"2030-01-01T00:00:00Z","version":9}]}`, 200)
	if !strings.Contains(body, `"deleted":true`) {
		t.Fatal("missing tombstone")
	}
	body = request(sh.PullByUser, "GET", "", 200)
	if strings.Count(body, key) != 1 || !strings.Contains(body, `"deleted":true`) {
		t.Fatal("pull leaked or hid rows")
	}
	if !strings.Contains(body, `"customData":`) || strings.Contains(body, `"payload"`) {
		t.Fatal("the devices read the content of a contact beside its ID")
	}
	request(h.CreateByUser, "POST", `{"id":"123@lid","contactInfo":{"isManual":true},"isActive":true}`, 200)
	request(h.GetByUser, "GET", "", 200)
	restored, err := service.GetContactByUser(ctx, u, "456@c.us")
	check(err)
	if restored.ID != c.ID || restored.Version != 11 || strings.Contains(string(restored.CustomData), "private") {
		t.Fatal("incorrect manual restore")
	}
	request(h.UpdateByUser, "PATCH", `{"contactInfo":{"duplicateIds":["789@c.us"]}}`, 200)
	if _, err = service.GetContactByUser(ctx, u, "456@c.us"); !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatal("alias not removed")
	}
	request(h.DeleteByUser, "DELETE", "", 200)
	other, err := service.GetContactByUser(ctx, owner(2, 1), key)
	check(err)
	if other.Version != 1 || other.IsDeleted || strings.Contains(string(other.CustomData), "private") {
		t.Fatal("other seat modified")
	}
}

func TestContactPortalEditsMySQL(t *testing.T) {
	db := contactTestDB(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(db.AutoMigrate(&models.CloudContact{}, &models.CloudContactMapping{}))
	check(db.Exec("CREATE TABLE users(id BIGINT PRIMARY KEY, tenant_id BIGINT)").Error)
	check(db.Exec("INSERT INTO users VALUES (1,1)").Error)
	ctx := t.Context()
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1}
	repo := repositories.NewCloudContactRepository(db)
	service := services.NewCloudContactService(repo)
	portal := services.NewAdminContactService(db, repo)

	type fields = map[string]any
	copyOf := func(version uint, message int, custom fields) services.CloudContactUpsert {
		data := fields{"email": "", "customTags": []string{"Old"}, "notes": "", "functions": []string{"reply"}, "lastMessageTimestamp": message}
		for key, value := range custom {
			data[key] = value
		}
		return services.CloudContactUpsert{ID: "a@c.us", Version: version, IsActive: true, UpdatedAt: time.Now(), CustomData: data,
			ContactInfo: fields{"name": "Ann", "preview": fields{"id": "m", "t": message}}}
	}
	push := func(input services.CloudContactUpsert) *services.CloudContactDTO {
		t.Helper()
		result, err := service.PushByUser(ctx, user, []services.CloudContactUpsert{input})
		check(err)
		if len(result.Conflicts) == 0 {
			return nil
		}
		return &result.Conflicts[0]
	}
	saved := func() (row models.CloudContact, custom fields, seen float64) {
		t.Helper()
		check(db.Where("contact_external_id = ?", "a@c.us").Take(&row).Error)
		check(json.Unmarshal(row.CustomData, &custom))
		var info struct{ Preview struct{ T float64 } }
		check(json.Unmarshal(row.ContactInfo, &info))
		return row, custom, info.Preview.T
	}

	if conflict := push(copyOf(1, 10, nil)); conflict != nil {
		t.Fatalf("new contact: %+v", conflict)
	}

	// Messages reach the portal, but they are no edit. An older one does not replace a newer one.
	_, _, err := service.UpdateContactByUser(ctx, user, "a@c.us", services.UpdateContactInput{
		CustomData: fields{"lastMessageTimestamp": 20}, ContactInfo: fields{"preview": fields{"id": "m", "t": 20}}})
	check(err)
	if row, _, seen := saved(); row.Version != 1 || seen != 20 {
		t.Fatalf("after a message: version %d, preview %v", row.Version, seen)
	}
	for _, step := range []struct {
		message int
		want    float64
	}{{30, 30}, {15, 30}} {
		if conflict := push(copyOf(1, step.message, nil)); conflict != nil {
			t.Fatalf("message %d: %+v", step.message, conflict)
		}
		if row, custom, seen := saved(); row.Version != 1 || seen != step.want || custom["lastMessageTimestamp"] != step.want {
			t.Fatalf("message %d: version %d, preview %v, %v", step.message, row.Version, seen, custom)
		}
	}

	// An edit in the portal wins over the old copy of a device, whether that has a lower or the same version.
	row, _, _ := saved()
	tags := "Portal"
	_, err = portal.UpdateContact(ctx, row.ID, services.UpdateAdminContactInput{Tags: &tags})
	check(err)
	for _, step := range []struct{ version, want uint }{{1, 2}, {2, 3}} {
		conflict := push(copyOf(step.version, 40, nil))
		if conflict == nil || conflict.Version != step.want || fmt.Sprint(conflict.CustomData["customTags"]) != "[Portal]" {
			t.Fatalf("device with version %d: %+v", step.version, conflict)
		}
	}

	// Then the device has the same and goes on: messages, a field that the cloud never had, and an edit.
	if conflict := push(copyOf(3, 50, fields{"customTags": []string{"Portal"}, "linkId": "7"})); conflict != nil {
		t.Fatalf("same content: %+v", conflict)
	}
	if row, custom, seen := saved(); row.Version != 3 || seen != 50 || custom["linkId"] != "7" {
		t.Fatalf("same content: version %d, preview %v, %v", row.Version, seen, custom)
	}
	if conflict := push(copyOf(4, 50, fields{"customTags": []string{"Mine"}})); conflict != nil {
		t.Fatalf("edit of the user: %+v", conflict)
	}
	_, _, err = service.UpdateContactByUser(ctx, user, "a@c.us", services.UpdateContactInput{CustomData: fields{"notes": "Mine"}})
	check(err)
	if row, custom, _ := saved(); row.Version != 5 || fmt.Sprint(custom["customTags"]) != "[Mine]" || custom["notes"] != "Mine" {
		t.Fatalf("edit of the user: version %d, %v", row.Version, custom)
	}

	// A device with a higher version hears of a deletion in a way that it does not ignore.
	check(portal.DeleteContact(ctx, row.ID))
	if conflict := push(copyOf(20, 60, nil)); conflict == nil || !conflict.Deleted || conflict.Version != 21 {
		t.Fatalf("deleted: %+v", conflict)
	}

	// A new message leaves the contact deleted.
	_, _, err = service.UpdateContactByUser(ctx, user, "a@c.us", services.UpdateContactInput{
		CustomData: fields{"lastMessageTimestamp": 70}, ContactInfo: fields{"preview": fields{"id": "m", "t": 70}}})
	if !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatalf("a message for a deleted contact: %v", err)
	}
	if _, err = service.CreateContactByUser(ctx, user, services.CreateContactInput{ExternalID: "a@c.us", CustomData: fields{"notes": ""}}); !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatalf("a deleted contact that a device creates again: %v", err)
	}

	// An edit of the user brings it back with the new content only.
	_, restored, err := service.UpdateContactByUser(ctx, user, "a@c.us", services.UpdateContactInput{CustomData: fields{"notes": "New"}})
	check(err)
	row, custom, _ := saved()
	if !restored || row.IsDeleted || !row.IsActive || row.Version != 22 || custom["notes"] != "New" ||
		fmt.Sprint(custom["customTags"]) != "[]" || custom["linkId"] != "" || custom["functions"] != nil {
		t.Fatalf("edit of a deleted contact: restored %v, %+v, %v", restored, row, custom)
	}
	_, restored, err = service.UpdateContactByUser(ctx, user, "a@c.us", services.UpdateContactInput{CustomData: fields{"email": "a@example.com"}})
	check(err)
	if _, custom, _ = saved(); restored || custom["notes"] != "New" || custom["email"] != "a@example.com" {
		t.Fatalf("the next edit: restored %v, %v", restored, custom)
	}
	// Another device still has the old copy, with a message that came later.
	conflict := push(copyOf(21, 80, fields{"notes": "Old"}))
	if conflict == nil || conflict.Deleted || conflict.Version != 23 || conflict.CustomData["notes"] != "New" || fmt.Sprint(conflict.CustomData["customTags"]) != "[]" {
		t.Fatalf("the old copy of another device: %+v", conflict)
	}

	// Tags are changed on a device that does not know what the portal changed.
	tagEdit := func(former, tags []string) string {
		t.Helper()
		_, _, err := service.UpdateContactByUser(ctx, user, "a@c.us", services.UpdateContactInput{CustomData: fields{"customTags": tags}, FormerTags: former})
		check(err)
		_, custom, _ := saved()
		return fmt.Sprint(custom["customTags"])
	}
	if got := tagEdit(nil, []string{"Old", "Portal"}); got != "[Old Portal]" {
		t.Fatalf("all tags: %s", got)
	}
	if got := tagEdit([]string{"Old", "Gone"}, []string{"Gone", "VIP"}); got != "[Portal VIP]" {
		t.Fatalf("changed tags: %s", got)
	}
	// Sent again after a lost answer.
	if got := tagEdit([]string{"Old", "Gone"}, []string{"Gone", "VIP"}); got != "[Portal VIP]" {
		t.Fatalf("the same change again: %s", got)
	}
	check(service.DeleteContactByUser(ctx, user, "a@c.us"))
	if _, _, err = service.UpdateContactByUser(ctx, user, "a@c.us", services.UpdateContactInput{CustomData: fields{"customTags": []string{"New name"}}, KeepDeleted: true}); !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatalf("renaming a tag everywhere: %v", err)
	}
	if got := tagEdit([]string{"Portal", "VIP"}, []string{"Portal", "VIP", "Back"}); got != "[Back]" {
		t.Fatalf("a deleted contact that gets a tag: %s", got)
	}
	// The user adds a deleted contact by hand.
	check(service.DeleteContactByUser(ctx, user, "a@c.us"))
	_, err = service.CreateContactByUser(ctx, user, services.CreateContactInput{AllowRestore: true, ExternalID: "a@c.us", IsActive: true, CustomData: fields{"customTags": []string{"Again"}}})
	check(err)
	if row, custom, _ = saved(); row.IsDeleted || custom["notes"] != "" || custom["email"] != "" || fmt.Sprint(custom["customTags"]) != "[Again]" {
		t.Fatalf("added by hand: %+v, %v", row, custom)
	}
}

// MySQL reports no changed row when a contact already has the same content and time.
func TestContactUnchangedUpdateMySQL(t *testing.T) {
	db := contactTestDB(t)
	if err := db.AutoMigrate(&models.CloudContact{}, &models.CloudContactMapping{}); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{"CREATE TABLE users(id BIGINT PRIMARY KEY, tenant_id BIGINT)", "INSERT INTO users VALUES (1,1)"} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now().UTC().Truncate(time.Second)
	repo := repositories.NewCloudContactRepository(db.Session(&gorm.Session{NowFunc: func() time.Time { return now }}))
	err := repo.WithOwner(t.Context(), 1, 1, func(writer repositories.ContactWriter) error {
		contact := &models.CloudContact{TenantID: 1, UserID: 1, ContactExternalID: "a@c.us", CustomData: []byte(`{}`), ContactInfo: []byte(`{}`), DataUpdatedAt: now}
		if err := writer.Create(contact); err != nil {
			return err
		}
		for range 2 {
			if err := writer.Update(contact); err != nil {
				return fmt.Errorf("the same content again: %w", err)
			}
		}
		missing := *contact
		missing.ID++
		if err := writer.Update(&missing); !errors.Is(err, gorm.ErrRecordNotFound) {
			return fmt.Errorf("another row with the same contact: %v", err)
		}
		missing.ContactExternalID = "b@c.us"
		if err := writer.Update(&missing); !errors.Is(err, gorm.ErrRecordNotFound) {
			return fmt.Errorf("a missing contact: %v", err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// WhatsApp can report one person with two IDs, and each contact then lists the other ID.
func TestContactSyncOfTwoIDsMySQL(t *testing.T) {
	db := contactTestDB(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(db.AutoMigrate(&models.CloudContact{}, &models.CloudContactMapping{}))
	check(db.Exec("CREATE TABLE users(id BIGINT PRIMARY KEY, tenant_id BIGINT)").Error)
	check(db.Exec("INSERT INTO users VALUES (1,1)").Error)
	ctx := t.Context()
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1}
	service := services.NewCloudContactService(repositories.NewCloudContactRepository(db))
	const phone, hidden = "1@c.us", "2@lid"
	item := func(id, other, notes string, version uint) services.CloudContactUpsert {
		return services.CloudContactUpsert{ID: id, Version: version, IsActive: true,
			ContactInfo: map[string]any{"duplicateIds": []string{other}}, CustomData: map[string]any{"notes": notes}}
	}
	push := func(items ...services.CloudContactUpsert) services.CloudContactSyncResult {
		t.Helper()
		result, err := service.PushByUser(ctx, user, items)
		check(err)
		return result
	}
	expect := func(id, wantID, notes string) {
		t.Helper()
		c, err := service.GetContactByUser(ctx, user, id)
		check(err)
		var custom map[string]any
		check(json.Unmarshal(c.CustomData, &custom))
		if c.ContactExternalID != wantID || custom["notes"] != notes {
			t.Fatalf("%s: got %s with %v", id, c.ContactExternalID, custom["notes"])
		}
	}

	// The second one has a higher version, but it is no edit of the first one.
	if result := push(item(phone, hidden, "Phone", 1)); len(result.Synced) != 1 {
		t.Fatalf("first: %+v", result)
	}
	expect(hidden, phone, "Phone")
	push(services.CloudContactUpsert{ID: hidden, Version: 9, Deleted: true})
	expect(phone, phone, "Phone")
	if _, _, err := service.UpdateContactByUser(ctx, user, hidden, services.UpdateContactInput{CustomData: map[string]any{"notes": "Hidden"}}); !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatalf("edit of the other ID: %v", err)
	}
	if err := service.DeleteContactByUser(ctx, user, hidden); !errors.Is(err, services.ErrCloudContactNotFound) {
		t.Fatalf("deletion of the other ID: %v", err)
	}
	expect(phone, phone, "Phone")
	if result := push(item(hidden, phone, "Hidden", 3)); len(result.Synced) != 1 || result.Synced[0].ID != hidden {
		t.Fatalf("second: %+v", result)
	}
	expect(phone, phone, "Phone")
	expect(hidden, hidden, "Hidden")

	// A deleted contact stays deleted, although the other one lists its ID.
	check(service.DeleteContactByUser(ctx, user, phone))
	if result := push(item(phone, hidden, "Old", 7)); len(result.Conflicts) != 1 || result.Conflicts[0].ID != phone || !result.Conflicts[0].Deleted {
		t.Fatalf("deleted: %+v", result)
	}
	expect(hidden, hidden, "Hidden")
}

// A list of duplicates counts only if it is one pair of IDs.
func TestContactDuplicateListsMySQL(t *testing.T) {
	db := contactTestDB(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(db.AutoMigrate(&models.CloudContact{}, &models.CloudContactMapping{}))
	check(db.Exec("CREATE TABLE users(id BIGINT PRIMARY KEY, tenant_id BIGINT)").Error)
	check(db.Exec("INSERT INTO users VALUES (1,1)").Error)
	ctx := t.Context()
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1}
	service := services.NewCloudContactService(repositories.NewCloudContactRepository(db))
	create := func(id string, info map[string]any) *models.CloudContact {
		t.Helper()
		c, err := service.CreateContactByUser(ctx, user, services.CreateContactInput{ExternalID: id, ContactInfo: info, IsActive: true})
		check(err)
		return c
	}
	aliases := func(id uint) (values []string) {
		t.Helper()
		check(db.Model(&models.CloudContactMapping{}).Where("contact_id = ?", id).Order("lookup_value").Pluck("lookup_value", &values).Error)
		return values
	}
	gone := func(id string) {
		t.Helper()
		if _, err := service.GetContactByUser(ctx, user, id); !errors.Is(err, services.ErrCloudContactNotFound) {
			t.Fatalf("%s: %v", id, err)
		}
	}

	// A list and its mappings from before.
	kept := create("1@lid", map[string]any{"phone": "1"})
	check(db.Exec(`UPDATE cloud_contacts SET contact_info = '{"phone":"1","duplicateIds":["2@lid","3@lid","4@c.us"]}' WHERE id = ?`, kept.ID).Error)
	for _, id := range []string{"2@lid", "3@lid", "4@c.us"} {
		check(db.Create(&models.CloudContactMapping{TenantID: 1, UserID: 1, ContactID: kept.ID, LookupValue: id, LookupType: "whatsapp_id", ContactExternalID: "1@lid"}).Error)
	}
	gone("3@lid")
	if c := create("2@lid", map[string]any{"formattedPhone": "Unknown user"}); c.ContactExternalID != "2@lid" || c.Phone != "" {
		t.Fatalf("another contact: %s, phone %q", c.ContactExternalID, c.Phone)
	}

	// The import of a device sends an empty list with the same version.
	_, err := service.PushByUser(ctx, user, []services.CloudContactUpsert{{ID: "1@lid", Version: 1, IsActive: true, ContactInfo: map[string]any{"duplicateIds": []string{}}}})
	check(err)
	if values := aliases(kept.ID); !slices.Equal(values, []string{"1", "1@lid"}) {
		t.Fatalf("after the correction: %v", values)
	}

	// A correct one still leads to the same person.
	create("5@c.us", map[string]any{"phone": "5", "duplicateIds": []string{"6@lid"}})
	c, err := service.GetContactByUser(ctx, user, "6@lid")
	check(err)
	if c.ContactExternalID != "5@c.us" {
		t.Fatal(c.ContactExternalID)
	}
}
