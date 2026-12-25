package services_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/api"
	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	applog "github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// objectStore is a small S3 server.
type objectStore struct {
	sync.Mutex
	objects map[string]string
	fails   bool
}

func (o *objectStore) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	o.Lock()
	defer o.Unlock()
	switch {
	case o.fails:
		w.WriteHeader(http.StatusForbidden)
	case r.Method == http.MethodPut:
		o.objects[r.URL.Path] = string(body)
	case r.Method == http.MethodDelete:
		delete(o.objects, r.URL.Path)
		w.WriteHeader(http.StatusNoContent)
	}
}

func (o *objectStore) fail(fails bool) {
	o.Lock()
	defer o.Unlock()
	o.fails = fails
}

func (o *objectStore) count() int {
	o.Lock()
	defer o.Unlock()
	return len(o.objects)
}

type storageFixture struct {
	t       *testing.T
	db      *gorm.DB
	auth    *services.AuthService
	store   *objectStore
	files   services.FileUploadService
	handler http.Handler
}

func noLimit(context.Context, uint) (int64, error) { return 1 << 40, nil }

func fileTables(t *testing.T) *gorm.DB {
	t.Helper()
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("requires disposable WAPRO_TEST_MYSQL_SOCKET")
	}
	open := func(schema string) *gorm.DB {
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
	root, name := open(""), "files_"+uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Exec("DROP DATABASE `" + name + "`") })
	db := open(name)
	baseline, err := os.ReadFile("../../migrations/000001_baseline_current_schema_mysql.sql")
	if err != nil {
		t.Fatal(err)
	}
	tables := regexp.MustCompile("(?s)CREATE TABLE IF NOT EXISTS `(?:file_uploads|cloud_media)` .*?;\n").FindAllString(string(baseline), -1)
	if len(tables) != 2 {
		t.Fatalf("found %d tables in the baseline", len(tables))
	}
	for _, table := range tables {
		if err := db.Exec(table).Error; err != nil {
			t.Fatal(err)
		}
	}
	return db
}

func migrateFiles(t *testing.T, db *gorm.DB) {
	t.Helper()
	sql, err := os.ReadFile("../../migrations/20261224_001_file_upload_storage_mysql.sql")
	if err != nil {
		t.Fatal(err)
	}
	// Session variables need one connection.
	if err := db.Connection(func(db *gorm.DB) error { return db.Exec(string(sql)).Error }); err != nil {
		t.Fatal(err)
	}
}

func newStorageFixture(t *testing.T) *storageFixture {
	t.Helper()
	db := fileTables(t)
	migrateFiles(t, db)
	if err := db.AutoMigrate(&models.Tenant{}, &models.User{}, &models.WhatsAppRole{}, &models.WhatsAppRolePermission{}, &models.Plan{},
		&models.Subscription{}, &models.UsagePeriod{}, &models.UsageLedger{}, &models.BillingEvent{}, &models.SeatInvitation{}); err != nil {
		t.Fatal(err)
	}
	f := &storageFixture{t: t, db: db, store: &objectStore{objects: map[string]string{}}}
	server := httptest.NewServer(f.store)
	t.Cleanup(server.Close)
	files, err := services.NewS3StorageService(services.S3Config{AccessKeyID: "id", SecretAccessKey: "key", Region: "auto", Endpoint: server.URL, BucketName: "b"})
	if err != nil {
		t.Fatal(err)
	}

	cfg := &config.Config{}
	cfg.App.LocaleHeader, cfg.App.DefaultLocale = "Accept-Language", "en"
	tenants, users := repositories.NewTenantRepository(db), repositories.NewUserRepository(db)
	billing := services.NewBillingService(repositories.NewBillingRepository(db), tenants, users, nil, cfg)
	if err := billing.SeedDefaultPlans(context.Background()); err != nil {
		t.Fatal(err)
	}
	f.auth = services.NewAuthService(users, tenants, repositories.NewWhatsAppRoleRepository(db), uuid.NewString(), time.Hour, time.Hour, time.Minute)
	f.auth.SetIdentityRepository(repositories.NewAuthIdentityRepository(db))
	f.auth.SetBillingService(billing)
	f.files = services.NewFileUploadService(repositories.NewFileUploadRepository(db), files, billing)
	gin.SetMode(gin.TestMode)
	f.handler = api.NewRouter(api.Dependencies{Database: db, AuthService: f.auth, BillingService: billing, Config: cfg,
		FileUploadService: f.files,
		CloudMedia:        services.NewCloudMediaService(repositories.NewCloudMediaRepository(db), services.NewStorageLimit(billing)),
		Translator:        i18n.NewManager("en"), Logger: applog.Initialize(applog.Config{Level: "FATAL"})})
	return f
}

// workspace creates a workspace with this much storage and its first members.
func (f *storageFixture) workspace(code string, limitMB, members int) []*member {
	f.t.Helper()
	tenant := models.Tenant{Code: code, ExternalID: code, IsActive: true}
	end := time.Now().Add(24 * time.Hour)
	if err := f.db.Create(&tenant).Error; err != nil {
		f.t.Fatal(err)
	}
	if err := f.db.Create(&models.Subscription{TenantID: tenant.ID, PlanCode: "business", Status: "active", SeatLimit: members, StorageLimitMB: limitMB, CurrentPeriodEnd: &end}).Error; err != nil {
		f.t.Fatal(err)
	}
	result := make([]*member, members)
	for i := range result {
		user := models.User{TenantID: tenant.ID, ExternalID: fmt.Sprintf("%s%d@c.us", code, i), Role: "admin", Status: "active"}
		if err := f.db.Create(&user).Error; err != nil {
			f.t.Fatal(err)
		}
		token, _, err := f.auth.GenerateTokenWithExpiry(user.ID, tenant.ID)
		if err != nil {
			f.t.Fatal(err)
		}
		result[i] = &member{f: f, id: user.ID, token: token}
	}
	return result
}

// later lets the time pass in which a file is kept after its last upload and after its release.
func (f *storageFixture) later() {
	f.t.Helper()
	if err := f.db.Exec(`UPDATE file_uploads SET last_upload_at = last_upload_at - INTERVAL 61 MINUTE,
		released_at = released_at - INTERVAL 61 MINUTE, deleting_at = deleting_at - INTERVAL 61 MINUTE`).Error; err != nil {
		f.t.Fatal(err)
	}
}

// clean runs the regular clean-up of the server. Then this many objects must be left.
func (f *storageFixture) clean(want int) {
	f.t.Helper()
	if err := f.files.DeleteReleasedFilesOnce(context.Background()); err != nil {
		f.t.Fatal(err)
	}
	f.wantObjects(want)
}

func (f *storageFixture) wantObjects(want int) {
	f.t.Helper()
	if got := f.store.count(); got != want {
		f.t.Fatalf("%d objects, want %d", got, want)
	}
}

// deletedFile uploads a file, saves its entry in the media library and deletes the entry.
func (m *member) deletedFile(content string) (url string) {
	m.f.t.Helper()
	url = m.url(content)
	id := uuid.NewString()
	m.json("POST", "/user/media", mediaEntry(id, url)+"}")
	m.json("DELETE", "/user/media/"+id, "")
	return url
}

type member struct {
	f     *storageFixture
	id    uint
	token string
}

func (m *member) send(method, path, contentType string, body io.Reader) (int, map[string]any) {
	m.f.t.Helper()
	req := httptest.NewRequest(method, "/api"+path, body)
	req.Header.Set("Authorization", "Bearer "+m.token)
	req.Header.Set("Content-Type", contentType)
	rec := httptest.NewRecorder()
	m.f.handler.ServeHTTP(rec, req)
	var reply map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil {
		m.f.t.Errorf("%s %s: %d %s", method, path, rec.Code, rec.Body)
	}
	return rec.Code, reply
}

func (m *member) upload(content string, fields ...string) (int, map[string]any) {
	m.f.t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	file, _ := form.CreateFormFile("file", "photo.jpg")
	io.WriteString(file, content)
	for i := 0; i < len(fields); i += 2 {
		form.WriteField(fields[i], fields[i+1])
	}
	form.Close()
	return m.send("POST", "/upload", form.FormDataContentType(), &body)
}

// url uploads a file that must be accepted, and returns its address.
func (m *member) url(content string, fields ...string) string {
	m.f.t.Helper()
	status, reply := m.upload(content, fields...)
	if status != 200 {
		m.f.t.Fatalf("upload: %d %v", status, reply)
	}
	return reply["data"].(map[string]any)["fileUrl"].(string)
}

func (f *storageFixture) used(m *member) any {
	f.t.Helper()
	status, reply := m.send("GET", "/billing/subscription", "", nil)
	if status != 200 {
		f.t.Fatalf("got %d %v", status, reply)
	}
	return reply["data"].(map[string]any)["storageUsedBytes"]
}

func (m *member) wantUsed(want int) {
	m.f.t.Helper()
	if used := m.f.used(m); used != float64(want) {
		m.f.t.Fatalf("used %v, want %d", used, want)
	}
}

func (m *member) json(method, path, body string) {
	m.f.t.Helper()
	if status, reply := m.send(method, path, "application/json", strings.NewReader(body)); status != 200 {
		m.f.t.Fatalf("%s %s: %d %v", method, path, status, reply)
	}
}

func mediaEntry(id, url string) string {
	return fmt.Sprintf(`{"id":%q,"name":"n","originalName":"n","type":"image","size":4,"url":%q,"mimeType":"image/jpeg","version":1,"updatedAt":%q`,
		id, url, time.Now().Format(time.RFC3339))
}

func TestFilesOfAWorkspaceAreStoredOnceMySQL(t *testing.T) {
	f := newStorageFixture(t)
	first, other := f.workspace("one", 1, 2), f.workspace("two", 1, 1)
	url := first[0].url("same")
	if again := first[1].url("same"); again != url {
		t.Errorf("a colleague got %s instead of %s", again, url)
	}
	first[0].wantUsed(4)
	if elsewhere := other[0].url("same"); elsewhere == url {
		t.Error("another workspace got the same file")
	}
	other[0].wantUsed(4)
	if f.store.count() != 2 {
		t.Errorf("%d objects", f.store.count())
	}

	// What the client says about the content does not count.
	var saved models.FileUpload
	f.db.Take(&saved, "file_url = ?", url)
	if different := first[1].url("different", "checksum", saved.Checksum); different == url {
		t.Error("a wrong checksum returned another file")
	}
	first[0].wantUsed(4 + 9)
}

func TestFullStorageMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	const mb = 1024 * 1024
	kept := strings.Repeat("a", mb-10)
	url := m.url(kept)
	status, reply := m.upload("12345678901")
	if status != 402 || reply["code"] != "STORAGE_LIMIT_REACHED" || reply["usedBytes"] != float64(mb-10) || reply["limitBytes"] != float64(mb) {
		t.Fatalf("got %d %v", status, reply)
	}
	if m.url(kept) != url { // takes no more room
		t.Error("the file was stored again")
	}
	m.url("1234567890")
	m.wantUsed(mb)

	// A smaller plan keeps the files and refuses only new ones. A larger one has room.
	limit := func(mb int) {
		f.db.Model(&models.Subscription{}).Where("1 = 1").Update("storage_limit_mb", mb)
	}
	f.db.Exec("UPDATE file_uploads SET file_size = file_size * 3")
	if status, _ := m.upload("x"); status != 402 {
		t.Errorf("got %d above the limit", status)
	}
	m.wantUsed(3 * mb)
	limit(4)
	m.url("x")
}

func TestUploadsAtTheSameTimeStayInTheStorageMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	const size = 200 * 1024
	statuses := make([]int, 12)
	var wait sync.WaitGroup
	for i := range statuses {
		wait.Add(1)
		go func() {
			defer wait.Done()
			// Two of each content.
			statuses[i], _ = m[i%2].upload(strings.Repeat(string(rune('a'+i/2)), size))
		}()
	}
	wait.Wait()
	stored := 0
	for _, status := range statuses {
		if status == 200 {
			stored++
		} else if status != 402 {
			t.Errorf("got %d", status)
		}
	}
	if stored != 10 || f.store.count() != 5 {
		t.Errorf("%d uploads and %d objects, want 10 and 5", stored, f.store.count())
	}
	m[0].wantUsed(5 * size)
}

func TestFailedUploadCanBeRepeatedMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	content := strings.Repeat("a", 700*1024)
	f.store.fail(true)
	if status, _ := m.upload(content); status != 500 {
		t.Fatalf("got %d", status)
	}
	f.store.fail(false)
	m.url(content)
	m.wantUsed(len(content))

	// One that is never repeated does not hold its storage for long.
	f.store.fail(true)
	m.upload("lost")
	m.wantUsed(len(content) + 4)
	f.db.Exec("UPDATE file_uploads SET last_upload_at = last_upload_at - INTERVAL 11 MINUTE")
	m.wantUsed(len(content))
}

func TestFileSizeLimitMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 100, 1)[0]
	const limit = 20 * 1024 * 1024
	m.url(strings.Repeat("a", limit))
	for _, size := range []int{limit + 1, limit + 2*1024*1024} { // the second one is too large for the request too
		if status, reply := m.upload(strings.Repeat("b", size)); status != 413 || reply["code"] != "FILE_TOO_LARGE" || reply["limitBytes"] != float64(limit) {
			t.Errorf("%d bytes: got %d %v", size, status, reply)
		}
	}
	m.wantUsed(limit)
}

func TestDeletedMediaFreesItsStorageMySQL(t *testing.T) {
	f := newStorageFixture(t)
	first, other := f.workspace("one", 1, 2), f.workspace("two", 1, 1)
	url := first[0].url("same")
	first[1].url("same")
	first[0].json("POST", "/user/media", mediaEntry("a", url)+"}")
	first[1].json("POST", "/user/media", mediaEntry("b", url)+"}")
	other[0].json("POST", "/user/media", mediaEntry("c", url)+"}")

	other[0].json("DELETE", "/user/media/c", "") // not its file
	first[0].json("DELETE", "/user/media/a", "")
	first[0].wantUsed(4)
	f.later()
	f.clean(1) // A colleague still uses it.
	first[1].json("DELETE", "/user/media/b", "")
	first[0].wantUsed(0)
	f.clean(1) // too early
	f.later()
	f.clean(0)
	var uploads int64
	if f.db.Model(&models.FileUploadUser{}).Where("file_upload_id NOT IN (SELECT id FROM file_uploads)").Count(&uploads); uploads != 0 {
		t.Errorf("%d uploads of deleted files are left", uploads)
	}

	// The same content can be uploaded again. The deletion can also come with a sync.
	url = first[0].url("same")
	first[0].json("POST", "/user/media", mediaEntry("d", url)+"}")
	first[0].json("POST", "/user/sync/media", `{"media":[`+mediaEntry("d", url)+`,"deleted":true}]}`)
	first[0].wantUsed(0)
	f.later()
	f.clean(0)
}

func TestFileOfAnUploadWithoutItsEntryYetIsKeptMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	url := m[0].url("same")
	m[0].json("POST", "/user/media", mediaEntry("a", url)+"}")
	f.later()
	if again := m[1].url("same"); again != url {
		t.Fatalf("got %s, want %s", again, url)
	}
	// The colleague's app has the address, but has not saved its entry when the only other one is deleted.
	m[0].json("DELETE", "/user/media/a", "")
	f.clean(1)
	m[1].json("POST", "/user/media", mediaEntry("b", url)+"}")
	f.later()
	f.clean(1)
	m[1].wantUsed(4)

	// An upload after the deletion keeps the file too.
	m[1].json("DELETE", "/user/media/b", "")
	f.later()
	if again := m[0].url("same"); again != url {
		t.Fatalf("got %s, want %s", again, url)
	}
	f.clean(1)
	m[0].wantUsed(4)
}

func TestFailedDeletionIsTriedAgainMySQL(t *testing.T) {
	f := newStorageFixture(t)
	first, other := f.workspace("one", 1, 1)[0], f.workspace("two", 1, 1)[0]
	url := first.deletedFile("same")
	other.deletedFile("other")
	f.later()
	f.store.fail(true)
	if f.files.DeleteReleasedFilesOnce(context.Background()) == nil {
		t.Error("the failure was not reported")
	}
	f.store.fail(false)

	// The object is still there, but it is not handed out or counted any more.
	if status, _ := first.send("POST", "/user/media", "application/json", strings.NewReader(mediaEntry("late", url)+"}")); status != 404 {
		t.Errorf("an entry for a file that is being deleted: %d", status)
	}
	first.wantUsed(0)
	if again := first.url("same"); again == url {
		t.Error("an upload got a file that is being deleted")
	}
	first.wantUsed(4)
	f.clean(2) // The other workspace was not tried yet. The failed one waits, also for a process that stopped in between.
	f.later()
	f.clean(1)
	first.wantUsed(4)
	var left int64
	if f.db.Model(&models.FileUpload{}).Count(&left); left != 1 {
		t.Errorf("%d files left, want 1", left)
	}
}

func TestSeveralServersCleanUpAtTheSameTimeMySQL(t *testing.T) {
	f := newStorageFixture(t)
	var kept []string
	for _, code := range []string{"one", "two"} {
		m := f.workspace(code, 1, 1)[0]
		kept = append(kept, m.url("kept"))
		for i := range 5 {
			m.deletedFile(fmt.Sprint(i))
		}
	}
	// More than one claim returns.
	add := "INSERT INTO file_uploads (tenant_id, user_id, file_key, file_name, file_url, file_size, checksum, content_type, folder, last_upload_at, stored_at, released_at) VALUES (1, 1, ?, 'n', ?, 4, ?, 't', 'f', ?, ?, ?)"
	now := time.Now() // MySQL may have another time zone.
	for i := range 120 {
		if err := f.db.Exec(add, fmt.Sprint("k", i), fmt.Sprint("u", i), fmt.Sprint("c", i), now, now, now).Error; err != nil {
			t.Fatal(err)
		}
	}
	f.later()
	var wait sync.WaitGroup
	for range 4 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			if err := f.files.DeleteReleasedFilesOnce(context.Background()); err != nil {
				t.Error(err)
			}
		}()
	}
	wait.Wait()
	f.clean(2)
	var left []string
	f.db.Model(&models.FileUpload{}).Order("id").Pluck("file_url", &left)
	if strings.Join(left, " ") != strings.Join(kept, " ") {
		t.Errorf("left %v, want %v", left, kept)
	}
}

func TestAFileWithoutAnEntryIsListedAndKeptMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	library := func(m *member) (entries []any) {
		t.Helper()
		status, reply := m.send("GET", "/user/media", "", nil)
		if status != 200 {
			t.Fatalf("got %d %v", status, reply)
		}
		entries, _ = reply["data"].(map[string]any)["data"].([]any)
		return entries
	}
	// Two servers at once.
	daysLater := func(days int) {
		t.Helper()
		if err := f.db.Model(&models.FileUpload{}).Where("1 = 1").Update("last_upload_at", time.Now().AddDate(0, 0, -days)).Error; err != nil {
			t.Fatal(err)
		}
		var wait sync.WaitGroup
		for range 2 {
			wait.Add(1)
			go func() {
				defer wait.Done()
				if err := repositories.NewFileUploadRepository(f.db).AddMissingEntries(context.Background()); err != nil {
					t.Error(err)
				}
			}()
		}
		wait.Wait()
	}
	m[0].json("POST", "/user/media", mediaEntry("a", m[0].url("listed"))+"}")
	url := m[0].url("lost entry") // Its link may be in a message or a plugin.
	m[0].deletedFile("deleted")
	f.store.fail(true)
	m[0].upload("failed")
	f.store.fail(false)
	daysLater(6)
	if got := library(m[0]); len(got) != 1 {
		t.Fatalf("too early: %v", got)
	}
	daysLater(8)
	daysLater(100)
	entries := library(m[0])
	if len(entries) != 2 {
		t.Fatalf("got %v", entries)
	}
	entry := entries[1].(map[string]any)
	if entry["url"] != url || entry["type"] != "other" || entry["name"] != "photo.jpg" || entry["size"] != float64(10) || entry["checksum"] == nil {
		t.Errorf("got %v", entry)
	}
	f.later()
	f.clean(2)
	m[0].wantUsed(6 + 10)

	// The user can delete it now. A colleague who uploads it again gets the next entry.
	m[0].json("DELETE", "/user/media/"+entry["id"].(string), "")
	m[0].wantUsed(6)
	if m[1].url("lost entry") != url {
		t.Error("the file was stored again")
	}
	daysLater(8)
	if first, second := library(m[0]), library(m[1]); len(first) != 1 || len(second) != 1 {
		t.Errorf("got %v and %v", first, second)
	}
}

func TestEntriesStayInTheWorkspaceOfTheirFileMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m, other := f.workspace("one", 1, 5), f.workspace("two", 1, 1)
	owner, moved, removed, disabled, active := m[0], m[1], m[2], m[3], m[4]
	f.db.Model(&models.User{}).Where("id = ?", owner.id).Updates(map[string]any{"role": "owner", "email": "owner@example.test"})
	entries := func(user *member) (urls []string) {
		t.Helper()
		if err := f.db.Model(&models.CloudMedia{}).Where("user_id = ? AND is_deleted = false", user.id).Order("url").Pluck("url", &urls).Error; err != nil {
			t.Fatal(err)
		}
		return urls
	}
	want := func(user *member, urls ...string) {
		t.Helper()
		slices.Sort(urls)
		if got := entries(user); !slices.Equal(got, urls) {
			t.Fatalf("got %v, want %v", got, urls)
		}
	}
	both := owner.url("both")
	owner.json("POST", "/user/media", mediaEntry("o", both)+"}")
	disabled.json("POST", "/user/media", mediaEntry("both", both)+"}")
	listed := moved.url("listed")
	moved.json("POST", "/user/media", mediaEntry("a", listed)+"}")
	outside := "https://elsewhere.example.test/x" // takes no storage
	disabled.json("POST", "/user/media", mediaEntry("x", outside)+"}")
	left := []string{both, listed, moved.url("moved"), removed.url("removed"), disabled.url("disabled")}
	own := active.url("active")
	used := f.used(owner)

	var next models.User
	f.db.Take(&next, other[0].id)
	f.db.Model(&models.User{}).Where("id = ?", moved.id).Update("tenant_id", next.TenantID)
	f.db.Delete(&models.User{}, removed.id)
	f.db.Model(&models.User{}).Where("id = ?", disabled.id).Update("status", "inactive")
	f.db.Exec("UPDATE file_uploads SET last_upload_at = last_upload_at - INTERVAL 8 DAY")
	files, ctx := repositories.NewFileUploadRepository(f.db), context.Background()
	for range 2 {
		if err := errors.Join(files.AddMissingEntries(ctx), files.MoveEntriesOfFormerUsers(ctx)); err != nil {
			t.Fatal(err)
		}
	}
	want(active, own) // not the owner's while the user is there
	want(owner, left...)
	want(disabled, outside)
	want(moved)
	if f.used(owner) != used {
		t.Error("the storage changed")
	}

	// A user who comes back gets the deletion, so that the file is not listed twice.
	f.db.Model(&models.User{}).Where("id = ?", disabled.id).Update("status", "active")
	if changes, _ := disabled.changes(""); changes["both"] != "deleted" {
		t.Errorf("got %v", changes)
	}
	// What a device had not sent before does not take it back.
	disabled.json("POST", "/user/sync/media", `{"media":[`+strings.Replace(mediaEntry("both", both), `"version":1`, `"version":9`, 1)+`}]}`)
	if status, _ := disabled.send("PATCH", "/user/media/both", "application/json", strings.NewReader(`{"name":"late","version":9}`)); status != 404 {
		t.Errorf("a late change: %d", status)
	}
	want(disabled, outside)
	want(owner, left...)
	disabled.url("both") // only a new upload does
	disabled.json("PATCH", "/user/media/both", `{"name":"new","version":1}`)
	want(disabled, both, outside)

	media := services.NewCloudMediaService(repositories.NewCloudMediaRepository(f.db), noLimit)
	user := models.User{TenantID: next.TenantID}
	user.ID = moved.id
	if items, err := media.ListMediaByUserAndSince(ctx, &user, time.Time{}); err != nil || len(items) != 0 {
		t.Errorf("got %v %v from the former workspace", items, err)
	}
	if media.DeleteByUser(ctx, &user, "a", nil) == nil || media.UpdateByUser(ctx, &user, services.CloudMediaDTO{ID: "a", Name: "x"}) == nil {
		t.Error("an entry of the former workspace was changed")
	}
}

// The next member of a seat gets its data, also when the invitation is accepted days later.
func TestASeatThatIsHandedOverKeepsItsFilesMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	owner, former := m[0], m[1]
	f.db.Model(&models.User{}).Where("id = ?", owner.id).Updates(map[string]any{"role": "owner", "email": "owner@example.test"})
	former.json("POST", "/user/media", mediaEntry("a", former.url("listed"))+"}")
	former.url("not listed")
	f.db.Model(&models.User{}).Where("id = ?", former.id).Update("status", "inactive")
	var seat models.User
	f.db.Take(&seat, former.id)
	f.db.Where("tenant_id = ?", seat.TenantID).Delete(&models.Subscription{}) // the plan does not matter
	invitation := models.SeatInvitation{TenantID: seat.TenantID, Email: "next@example.test", TokenDigest: "digest", SentAt: time.Now(), HandoverUserID: &seat.ID, ExpiresAt: time.Now().Add(time.Hour)}
	if err := f.db.Create(&invitation).Error; err != nil {
		t.Fatal(err)
	}
	f.db.Exec("UPDATE file_uploads SET last_upload_at = last_upload_at - INTERVAL 8 DAY")
	files, ctx := repositories.NewFileUploadRepository(f.db), context.Background()
	want := func(user *member, want int64) {
		t.Helper()
		if err := errors.Join(files.AddMissingEntries(ctx), files.MoveEntriesOfFormerUsers(ctx)); err != nil {
			t.Fatal(err)
		}
		var got int64
		if f.db.Model(&models.CloudMedia{}).Where("user_id = ? AND is_deleted = false", user.id).Count(&got); got != want {
			t.Errorf("%d entries, want %d", got, want)
		}
	}
	want(former, 2)
	// Nobody accepted it.
	f.db.Model(&invitation).Update("expires_at", time.Now().Add(-time.Hour))
	want(owner, 2)
}

func TestOneFileWithoutAnEntryDoesNotHoldUpOthersMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	bad, good := m.url("bad"), m.url("good")
	f.db.Exec("UPDATE file_uploads SET file_name = 'bad' WHERE file_url = ?", bad)
	f.db.Exec("UPDATE file_uploads SET last_upload_at = last_upload_at - INTERVAL 8 DAY")
	if err := f.db.Exec("CREATE TRIGGER refuse BEFORE INSERT ON cloud_media FOR EACH ROW IF NEW.name = 'bad' THEN SIGNAL SQLSTATE '45000'; END IF").Error; err != nil {
		t.Fatal(err)
	}
	if err := repositories.NewFileUploadRepository(f.db).AddMissingEntries(context.Background()); err == nil {
		t.Error("the failure was not reported")
	}
	var urls []string
	if f.db.Model(&models.CloudMedia{}).Pluck("url", &urls); !slices.Equal(urls, []string{good}) {
		t.Errorf("got %v", urls)
	}
}

// changes returns the names of what a device gets from a pull, and its next cursor.
func (m *member) changes(since string) (map[string]string, string) {
	m.f.t.Helper()
	status, reply := m.send("GET", "/user/sync/media?since="+since, "", nil)
	if status != 200 {
		m.f.t.Fatalf("got %d %v", status, reply)
	}
	data, got := reply["data"].(map[string]any), map[string]string{}
	entries, _ := data["media"].([]any)
	for _, entry := range entries {
		entry := entry.(map[string]any)
		got[entry["id"].(string)] = entry["name"].(string)
		if entry["deleted"] == true {
			got[entry["id"].(string)] = "deleted"
		}
	}
	return got, data["syncedAt"].(string)
}

// minutesLater lets the time pass since the last changes of the entries.
func (f *storageFixture) minutesLater(minutes int) {
	f.t.Helper()
	if err := f.db.Exec("UPDATE cloud_media SET updated_at = updated_at - INTERVAL ? MINUTE", minutes).Error; err != nil {
		f.t.Fatal(err)
	}
}

func TestDeletionReachesTheOtherDevicesMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	device, colleague := m[0], m[1] // both devices of the first member use the same account
	url := device.url("same")
	colleague.json("POST", "/user/media", mediaEntry("c", colleague.url("same"))+"}")
	device.json("POST", "/user/media", mediaEntry("a", url)+"}")
	push := func(version int, name string) {
		t.Helper()
		body := strings.Replace(mediaEntry("a", url), `"name":"n"`, fmt.Sprintf(`"name":%q`, name), 1)
		device.json("POST", "/user/sync/media", `{"media":[`+strings.Replace(body, `"version":1`, fmt.Sprintf(`"version":%d`, version), 1)+`}]}`)
	}
	want := func(since string, want map[string]string) (cursor string) {
		t.Helper()
		got, cursor := device.changes(since)
		if !maps.Equal(got, want) {
			t.Fatalf("got %v, want %v", got, want)
		}
		return cursor
	}
	cursor := want("", map[string]string{"a": "n"})
	f.minutesLater(5)
	want(cursor, map[string]string{})

	device.json("DELETE", "/user/media/a", "")
	want(cursor, map[string]string{"a": "deleted"})
	device.json("DELETE", "/user/media/a", "") // sent again, because the answer was lost
	push(9, "stale")
	if status, _ := device.send("PATCH", "/user/media/a", "application/json", strings.NewReader(`{"name":"stale","version":9}`)); status != 404 {
		t.Errorf("a change of a deleted entry: %d", status)
	}
	// The app sends the whole entry when a change of it gets a 404 after an upload.
	if status, _ := device.send("POST", "/user/media", "application/json", strings.NewReader(mediaEntry("a", url)+"}")); status != 404 {
		t.Errorf("a creation of a deleted entry: %d", status)
	}
	want("", map[string]string{"a": "deleted"})
	device.wantUsed(4) // of the colleague

	// An upload by a colleague does not bring it back.
	colleague.url("same")
	push(9, "stale")
	if status, _ := device.send("PATCH", "/user/media/a", "application/json", strings.NewReader(`{"name":"stale","version":9}`)); status != 404 {
		t.Errorf("a change after the upload of a colleague: %d", status)
	}
	want("", map[string]string{"a": "deleted"})

	// The other device uploads the same file again under the entry that it still lists.
	f.minutesLater(5)
	device.url("same")
	device.json("PATCH", "/user/media/a", fmt.Sprintf(`{"url":%q,"version":1}`, url))
	cursor = want(cursor, map[string]string{"a": "n"})
	colleague.json("DELETE", "/user/media/c", "")
	device.wantUsed(4)

	// A device with an older version does not replace a newer one.
	device.json("PATCH", "/user/media/a", `{"name":"new"}`)
	push(1, "old")
	want("", map[string]string{"a": "new"})
	push(20, "newest")
	f.minutesLater(5)
	want("", map[string]string{"a": "newest"})
	want(cursor, map[string]string{})

	// An entry that is created again after its deletion is newer than the deletion, which other devices may have.
	version := func() (got uint) {
		f.db.Model(&models.CloudMedia{}).Where("media_id = 'a'").Pluck("version", &got)
		return got
	}
	device.json("DELETE", "/user/media/a", "")
	deleted := version()
	device.url("same")
	device.json("POST", "/user/media", mediaEntry("a", url)+"}")
	if got := version(); got <= deleted {
		t.Errorf("version %d after the deletion %d", got, deleted)
	}
}

// A device deleted the file while it was offline, and another one uploaded it again before the deletion arrived.
func TestLateDeletionKeepsALaterUploadMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	device, colleague := m[0], m[1]
	url := device.url("same")
	device.json("POST", "/user/media", mediaEntry("a", url)+"}")
	deletedAgo := func(ago time.Duration) string {
		return fmt.Sprintf("/user/media/a?deletedAgoMs=%d", ago.Milliseconds())
	}
	uploadedAgo := func(minutes int) {
		t.Helper()
		if err := f.db.Exec("UPDATE file_upload_users SET uploaded_at = ? WHERE user_id = ?", time.Now().Add(-time.Duration(minutes)*time.Minute), device.id).Error; err != nil {
			t.Fatal(err)
		}
	}
	uploadedAgo(5)
	f.minutesLater(5)
	_, cursor := device.changes("")
	if changes, _ := device.changes(cursor); len(changes) != 0 {
		t.Fatalf("got %v", changes)
	}
	device.json("DELETE", deletedAgo(10*time.Minute), "")
	if changes, _ := device.changes(cursor); changes["a"] != "n" { // for the device that deleted it
		t.Errorf("got %v", changes)
	}
	device.wantUsed(4)
	if status, _ := device.send("DELETE", "/user/media/a?deletedAgoMs=-1", "", nil); status != 400 {
		t.Errorf("got %d", status)
	}

	colleague.url("same") // the upload of a colleague does not count
	device.json("DELETE", deletedAgo(2*time.Minute), "")
	if changes, _ := device.changes(cursor); changes["a"] != "deleted" {
		t.Errorf("got %v", changes)
	}
}

// The user uploaded the file again, and a colleague deletes it before the entry is saved.
func TestAnEntryComesBackAfterAColleagueDeletedTheFileMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	device, colleague := m[0], m[1]
	url := device.url("same")
	device.json("POST", "/user/media", mediaEntry("a", url)+"}")
	colleague.json("POST", "/user/media", mediaEntry("c", colleague.url("same"))+"}")
	device.json("DELETE", "/user/media/a", "")
	device.url("same")
	colleague.json("DELETE", "/user/media/c", "")
	device.wantUsed(0)

	// It needs room like any file that comes back.
	colleague.json("POST", "/user/media", mediaEntry("big", colleague.url(strings.Repeat("b", 1024*1024)))+"}")
	if status, _ := device.send("PATCH", "/user/media/a", "application/json", strings.NewReader(`{"name":"new"}`)); status != 402 {
		t.Errorf("without room: %d", status)
	}
	colleague.json("DELETE", "/user/media/big", "")
	device.json("PATCH", "/user/media/a", `{"name":"new"}`)
	if changes, _ := device.changes(""); changes["a"] != "new" {
		t.Errorf("got %v", changes)
	}
	device.wantUsed(4)
	f.later()
	f.clean(1)
}

// Another device deletes an entry that is deleted already.
func TestARepeatedDeletionTakesBackTheUploadBeforeItMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	device, colleague := m[0], m[1]
	patch := func(want int) {
		t.Helper()
		if status, _ := device.send("PATCH", "/user/media/a", "application/json", strings.NewReader(`{"name":"late"}`)); status != want {
			t.Errorf("got %d, want %d", status, want)
		}
	}
	device.json("POST", "/user/media", mediaEntry("a", device.url("same"))+"}")
	device.json("DELETE", "/user/media/a?deletedAgoMs=0", "")
	device.url("same") // and the entry is not saved yet
	device.json("DELETE", "/user/media/a?deletedAgoMs=0", "")
	device.wantUsed(0)
	patch(404)

	// A deletion that was made before the upload does not.
	device.url("same")
	device.json("DELETE", "/user/media/a?deletedAgoMs=60000", "")
	device.wantUsed(4)
	patch(200)

	device.json("DELETE", "/user/media/a?deletedAgoMs=0", "")
	if err := f.db.Exec("UPDATE file_upload_users SET uploaded_at = ?", time.Now().Add(-time.Hour)).Error; err != nil {
		t.Fatal(err)
	}
	colleague.url("same")
	device.json("DELETE", "/user/media/a?deletedAgoMs=60000", "") // sent again, because the answer was lost
	device.wantUsed(4)
}

// The second deletion of an entry changes nothing, unless the user uploaded the file again.
func TestARepeatedDeletionMySQL(t *testing.T) {
	for _, query := range []string{"", "?deletedAgoMs=0"} {
		f := newStorageFixture(t)
		m := f.workspace("one", 1, 2)
		user, colleague := m[0], m[1]
		url := user.url("same")
		user.json("POST", "/user/media", mediaEntry("a", url)+"}")
		user.json("DELETE", "/user/media/a", "")
		user.json("DELETE", "/user/media/a"+query, "")
		user.wantUsed(0)
		colleague.url("same") // and the entry is not saved yet
		for range 2 {
			user.json("DELETE", "/user/media/a"+query, "")
			user.wantUsed(4)
		}
		f.later()
		f.clean(1)
		colleague.json("POST", "/user/media", mediaEntry("b", url)+"}")

		colleague.json("DELETE", "/user/media/b", "")
		user.wantUsed(0)
		user.url("same")
		user.wantUsed(4)
		user.json("DELETE", "/user/media/a"+query, "")
		user.wantUsed(0)
	}
}

// The entry that the server adds for a file kept after a deletion belongs to the last uploader.
func TestLastUploaderOfAKeptFileMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 3)
	url := m[0].url("same")
	m[0].json("POST", "/user/media", mediaEntry("a", url)+"}")
	m[1].url("same")
	m[2].url("same")
	if err := f.db.Exec("UPDATE file_upload_users SET uploaded_at = uploaded_at - INTERVAL 1 HOUR WHERE user_id = ?", m[0].id).Error; err != nil {
		t.Fatal(err)
	}
	m[0].json("DELETE", "/user/media/a?deletedAgoMs=60000", "")
	m[0].wantUsed(4)
	if err := f.db.Exec("UPDATE file_uploads SET last_upload_at = last_upload_at - INTERVAL 8 DAY").Error; err != nil {
		t.Fatal(err)
	}
	if err := repositories.NewFileUploadRepository(f.db).AddMissingEntries(context.Background()); err != nil {
		t.Fatal(err)
	}
	var entries []models.CloudMedia
	if err := f.db.Find(&entries, "is_deleted = ?", false).Error; err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].UserID != m[2].id {
		t.Errorf("got %+v, want one entry of user %d", entries, m[2].id)
	}
}

// The upload fails, and the next one stores a new file.
func TestAnUploadDuringADeletionMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	repo, ctx := repositories.NewFileUploadRepository(f.db), context.Background()
	url := m.deletedFile("same")
	var file models.FileUpload
	if err := f.db.Take(&file).Error; err != nil {
		t.Fatal(err)
	}
	f.later()
	claimed, err := repo.ClaimReleased(ctx)
	if err != nil || len(claimed) != 1 {
		t.Fatalf("claimed %v, %v", claimed, err)
	}
	if err := repo.MarkStored(ctx, &file, m.id, 1024*1024); !errors.Is(err, repositories.ErrFileDeleting) {
		t.Errorf("got %v", err)
	}
	m.wantUsed(0)
	if m.url("same") == url {
		t.Error("the next upload got the file that is being deleted")
	}
	m.wantUsed(4)
}

// An upload before the last deletion of the file does not count for any entry of the user.
func TestAnUploadBeforeTheLastDeletionBringsNothingBackMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	owner, user := m[0], m[1]
	f.db.Model(&models.User{}).Where("id = ?", owner.id).Updates(map[string]any{"role": "owner", "email": "owner@example.test"})
	deletions := map[string]func(){
		"deleted": func() { user.json("DELETE", "/user/media/second", "") },
		"moved": func() {
			f.db.Model(&models.User{}).Where("id = ?", user.id).Update("status", "inactive")
			if err := repositories.NewFileUploadRepository(f.db).MoveEntriesOfFormerUsers(context.Background()); err != nil {
				t.Fatal(err)
			}
			f.db.Model(&models.User{}).Where("id = ?", user.id).Update("status", "active")
		},
	}
	for name, remove := range deletions {
		t.Run(name, func(t *testing.T) {
			f.db.Exec("DELETE FROM cloud_media")
			user.json("POST", "/user/media", mediaEntry("first", user.url(name))+"}")
			user.json("DELETE", "/user/media/first", "")
			url := user.url(name)
			user.json("POST", "/user/media", mediaEntry("second", url)+"}")
			remove()
			user.json("POST", "/user/sync/media", `{"media":[`+strings.Replace(mediaEntry("first", url), `"version":1`, `"version":9`, 1)+`}]}`)
			if status, _ := user.send("PATCH", "/user/media/first", "application/json", strings.NewReader(`{"name":"late"}`)); status != 404 {
				t.Errorf("got %d", status)
			}
			if changes, _ := user.changes(""); changes["first"] != "deleted" || changes["second"] != "deleted" {
				t.Errorf("got %v", changes)
			}
		})
	}
}

// The app sends only what was changed, and then its next sync has the whole entry.
func TestASyncWithTheVersionOfAChangeDoesNotReplaceItMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	url := m.url("same")
	entry := func(version int, ago time.Duration) string {
		at := time.Now().Add(-ago).UTC().Format(time.RFC3339Nano)
		return fmt.Sprintf(`{"id":"a","name":"n","originalName":"n","type":"image","size":4,"url":%q,"mimeType":"image/png","tags":[],"version":%d,"updatedAt":%q}`, url, version, at)
	}
	m.json("POST", "/user/media", entry(1, 10*time.Minute))
	m.json("PATCH", "/user/media/a", `{"tags":["t"],"version":2}`) // the other device
	m.json("PATCH", "/user/media/a", `{"name":"new","version":3}`)
	m.json("POST", "/user/sync/media", `{"media":[`+entry(3, time.Minute)+`]}`)
	var stored models.CloudMedia
	if err := f.db.Where("media_id = ?", "a").Take(&stored).Error; err != nil || stored.Name != "new" || string(stored.Tags) != `["t"]` {
		t.Errorf("got %q with %s, %v", stored.Name, stored.Tags, err)
	}
}

func TestAnUploadThatEndsAfterADeletionKeepsTheFileMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	repo, ctx := repositories.NewFileUploadRepository(f.db), context.Background()
	url := m[0].url("same")
	m[0].json("POST", "/user/media", mediaEntry("a", url)+"}")
	var file models.FileUpload // the second upload began before the first one ended
	if err := f.db.Take(&file).Error; err != nil {
		t.Fatal(err)
	}
	m[0].json("DELETE", "/user/media/a", "")
	m[0].wantUsed(0)
	var full *repositories.StorageLimitError
	if err := repo.MarkStored(ctx, &file, m[1].id, 3); !errors.As(err, &full) {
		t.Errorf("without room: %v", err)
	}
	m[0].wantUsed(0)
	if err := repo.MarkStored(ctx, &file, m[1].id, 4); err != nil {
		t.Fatal(err)
	}
	m[1].wantUsed(4)
	m[1].json("POST", "/user/media", mediaEntry("b", url)+"}")
	if err := f.db.Take(&file, file.ID).Error; err != nil || file.UserID != m[1].id {
		t.Errorf("the file belongs to %d, %v", file.UserID, err)
	}
	f.later()
	f.clean(1)
}

// The clocks of the devices do not matter.
func TestPullUsesTheClockOfTheServerMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	_, cursor := m.changes("")
	for _, clock := range []time.Duration{-48 * time.Hour, 48 * time.Hour} {
		id := clock.String()
		m.json("POST", "/user/media", strings.Replace(mediaEntry(id, "https://elsewhere.example.test/"+id), time.Now().Format("2006-01-02"), time.Now().Add(clock).Format("2006-01-02"), 1)+"}")
	}
	if got, _ := m.changes(cursor); len(got) != 2 {
		t.Errorf("got %v", got)
	}
}

func TestEntryOfADeletedFileNeedsRoomMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	content, other := strings.Repeat("a", 700*1024), strings.Repeat("b", 600*1024)
	url := m.deletedFile(content)
	m.json("POST", "/user/media", mediaEntry("other", m.url(other))+"}")
	entry := func(id string) (int, map[string]any) {
		t.Helper()
		return m.send("POST", "/user/media", "application/json", strings.NewReader(mediaEntry(id, url)+"}"))
	}
	if status, reply := entry("a"); status != 402 || reply["code"] != "STORAGE_LIMIT_REACHED" || reply["usedBytes"] != float64(len(other)) {
		t.Errorf("got %d %v", status, reply)
	}
	m.json("POST", "/user/sync/media", `{"media":[`+mediaEntry("a", url)+`}]}`)
	m.json("PATCH", "/user/media/other", `{"name":"new"}`) // a change of a listed file needs none
	m.wantUsed(len(other))

	m.json("DELETE", "/user/media/other", "")
	if status, reply := entry("a"); status != 200 {
		t.Errorf("got %d %v", status, reply)
	}
	if status, _ := entry("a"); status != 200 { // sent again
		t.Errorf("got %d", status)
	}
	m.wantUsed(len(content))
	f.later()
	f.clean(1)
	var rows int64
	if f.db.Model(&models.CloudMedia{}).Where("media_id = 'a'").Count(&rows); rows != 1 {
		t.Errorf("%d rows", rows)
	}
}

func TestDeletingAFileDeletesItsRepeatedEntriesMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 2)
	url := m[0].url("same")
	m[1].url("same")
	for _, id := range []string{"a", "b"} { // two devices of one user
		m[0].json("POST", "/user/media", mediaEntry(id, url)+"}")
	}
	m[1].json("POST", "/user/media", mediaEntry("c", url)+"}")
	m[0].json("DELETE", "/user/media/a", "")
	m[0].wantUsed(4) // The colleague still has it.
	m[1].json("DELETE", "/user/media/c", "")
	m[0].wantUsed(0)
	f.later()
	f.clean(0)
}

func TestAnEntryLeadsToAFileThatWasStoredAgainMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	old := m.deletedFile("same")
	f.later()
	f.clean(0)
	m.json("POST", "/user/media", mediaEntry("a", old)+"}") // from a device that did not know of the deletion
	url := m.url("same")
	if url == old {
		t.Fatal("the upload got the address of the deleted file")
	}
	m.json("PATCH", "/user/media/a", fmt.Sprintf(`{"url":%q}`, url))
	m.json("DELETE", "/user/media/a", "")
	m.wantUsed(0)
	f.later()
	f.clean(0)
}

func TestCleanUpRunsUntilTheServerStopsMySQL(t *testing.T) {
	f := newStorageFixture(t)
	f.workspace("one", 1, 1)[0].deletedFile("same")
	f.later()
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		f.files.DeleteReleasedFiles(ctx) // begins at the start of the server
	}()
	for wait := time.Now(); f.store.count() > 0; time.Sleep(10 * time.Millisecond) {
		if time.Since(wait) > 10*time.Second {
			t.Fatal("the object was not deleted")
		}
	}
	stop()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("the clean-up did not stop")
	}
}

func TestDeletedFileNeedsRoomToComeBackMySQL(t *testing.T) {
	f := newStorageFixture(t)
	m := f.workspace("one", 1, 1)[0]
	content := strings.Repeat("a", 700*1024)
	url := m.url(content)
	m.json("POST", "/user/media", mediaEntry("a", url)+"}")
	m.json("DELETE", "/user/media/a", "")
	m.wantUsed(0)
	other := strings.Repeat("b", 600*1024)
	m.url(other)
	if status, reply := m.upload(content); status != 402 || reply["usedBytes"] != float64(len(other)) {
		t.Errorf("got %d %v", status, reply)
	}
	m.url("small")
	f.db.Exec("DELETE FROM file_uploads WHERE file_size = ?", len(other))
	if again := m.url(content); again != url {
		t.Errorf("the file that is still there was stored again as %s", again)
	}
	m.wantUsed(len(content) + 5)
}

// AutoMigrate creates the columns, but not all keys.
func TestFileUploadMigrationAfterAutoMigrateMySQL(t *testing.T) {
	db := fileTables(t)
	if err := db.Migrator().DropTable("file_uploads", "cloud_media"); err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&models.FileUpload{}, &models.CloudMedia{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	for i, stored := range []*time.Time{nil, &now, &now} {
		if err := db.Create(&models.FileUpload{TenantID: 1, FileKey: fmt.Sprint(i), Checksum: "sum", LastUploadAt: now, StoredAt: stored}).Error; err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		migrateFiles(t, db)
		var keys []string
		if db.Model(&models.FileUpload{}).Pluck("file_key", &keys); strings.Join(keys, ",") != "1" {
			t.Fatalf("kept %v", keys)
		}
	}
	if db.Create(&models.FileUpload{TenantID: 1, FileKey: "9", Checksum: "sum", LastUploadAt: now}).Error == nil {
		t.Error("the same content could be saved twice in a workspace")
	}
	for _, index := range []string{"idx_file_uploads_tenant_checksum", "idx_file_uploads_tenant_url", "idx_file_uploads_released_at"} {
		if !db.Migrator().HasIndex(&models.FileUpload{}, index) {
			t.Errorf("no %s", index)
		}
	}
	if !db.Migrator().HasIndex(&models.CloudMedia{}, "idx_cloud_media_tenant_url") {
		t.Error("no idx_cloud_media_tenant_url")
	}
}

func TestFileUploadMigrationMySQL(t *testing.T) {
	db := fileTables(t)
	add := "INSERT INTO file_uploads (tenant_id, user_id, file_key, file_name, file_url, file_size, checksum, content_type, folder) VALUES (?, ?, ?, 'n', ?, 4, 'sum', 't', 'f')"
	for i, tenant := range []int{1, 1, 2} {
		if err := db.Exec(add, tenant, i+1, fmt.Sprint(i), fmt.Sprint(i)).Error; err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		migrateFiles(t, db)
		var keys []string
		if err := db.Raw("SELECT file_key FROM file_uploads WHERE stored_at IS NOT NULL ORDER BY id").Scan(&keys).Error; err != nil {
			t.Fatal(err)
		}
		if strings.Join(keys, ",") != "0,2" {
			t.Fatalf("kept %v", keys)
		}
		var unset int
		if db.Raw("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'file_uploads' AND COLUMN_NAME = 'stored_at' AND COLUMN_DEFAULT IS NULL").Scan(&unset); unset != 1 {
			t.Error("a new upload would count as stored at once")
		}
	}
	if db.Exec(add, 1, 9, "9", "9").Error == nil {
		t.Error("the same content could be saved twice in a workspace")
	}
}
