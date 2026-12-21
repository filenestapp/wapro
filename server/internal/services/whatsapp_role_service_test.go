package services

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"sort"
	"testing"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// storingRoleRepo keeps one role permission row in memory, like the database row the role
// editor writes and /auth/permissions reads.
type storingRoleRepo struct {
	authTestRoleRepo
	perm *models.WhatsAppRolePermission
}

func (r *storingRoleRepo) FindByID(ctx context.Context, tenantID, roleID uint) (*models.WhatsAppRole, error) {
	return &models.WhatsAppRole{TenantID: tenantID}, nil
}

func (r *storingRoleRepo) GetRolePermission(ctx context.Context, roleID uint) (*models.WhatsAppRolePermission, error) {
	if r.perm == nil {
		return nil, gorm.ErrRecordNotFound
	}
	copied := *r.perm
	return &copied, nil
}

func (r *storingRoleRepo) UpsertRolePermission(ctx context.Context, perm *models.WhatsAppRolePermission) error {
	copied := *perm
	r.perm = &copied
	return nil
}

func TestDecodeRolePermissionSetResolvesEveryCatalogKey(t *testing.T) {
	perm := &models.WhatsAppRolePermission{
		PagesJSON:      `{"dashboard":false,"destiny":false,"retired-page":true}`,
		OperationsJSON: `{"contacts:sync":false,"retired:op":true}`,
	}
	got := decodeRolePermissionSet(perm)

	for k := range defaultExtensionPages() {
		if _, ok := got.Pages[k]; !ok {
			t.Errorf("page %q missing from decoded role", k)
		}
	}
	for k := range defaultExtensionOperations() {
		if _, ok := got.Operations[k]; !ok {
			t.Errorf("operation %q missing from decoded role", k)
		}
	}
	// Explicit keys are kept as stored, including keys outside the catalog.
	if got.Pages["dashboard"] || got.Pages["destiny"] || !got.Pages["retired-page"] {
		t.Errorf("explicit pages changed: %v", got.Pages)
	}
	if got.Operations["contacts:sync"] || !got.Operations["retired:op"] {
		t.Errorf("explicit operations changed: %v", got.Operations)
	}
	// Missing legacy keys keep their default; missing Auto-forward keys are denied.
	if !got.Pages["contacts"] || !got.Operations["contacts:create"] {
		t.Errorf("missing legacy keys lost their default: contacts=%v contacts:create=%v", got.Pages["contacts"], got.Operations["contacts:create"])
	}
	if got.Pages["message-forwarding"] || got.Operations["message-forwarding:update"] {
		t.Errorf("missing Auto-forward keys granted: page=%v op=%v", got.Pages["message-forwarding"], got.Operations["message-forwarding:update"])
	}

	explicit := decodeRolePermissionSet(&models.WhatsAppRolePermission{
		PagesJSON:      `{"message-forwarding":true}`,
		OperationsJSON: `{"message-forwarding:update":true}`,
	})
	if !explicit.Pages["message-forwarding"] || !explicit.Operations["message-forwarding:update"] {
		t.Errorf("explicit Auto-forward opt-in not honored: %v %v", explicit.Pages["message-forwarding"], explicit.Operations["message-forwarding:update"])
	}
}

func TestDecodeRolePermissionSetLegacyColumnsAndInvalidJSON(t *testing.T) {
	perm := &models.WhatsAppRolePermission{
		PagesJSON:  `not json`,
		SmartReply: false, Translate: true, Screenshot: true, QuickReply: false, MessageFunctions: false,
	}
	got := decodeRolePermissionSet(perm)
	wantPages := defaultExtensionPages()
	wantPages["message-forwarding"] = false
	if !reflect.DeepEqual(got.Pages, wantPages) {
		t.Errorf("invalid pages JSON: got %v, want catalog defaults with Auto-forward denied", got.Pages)
	}
	for k, want := range map[string]bool{
		"smartReply": false, "translate": true, "screenshot": true, "quickReply": false,
		"messageFunctions": false, "contactSettings": false, "email": false,
		"contacts:sync": true, "message-forwarding:update": false,
	} {
		if got.Operations[k] != want {
			t.Errorf("legacy columns: operation %q=%v, want %v", k, got.Operations[k], want)
		}
	}
}

func TestGetRolePermissionsReturnsResolvedCatalog(t *testing.T) {
	ctx := context.Background()
	repo := &storingRoleRepo{}
	svc := NewWhatsAppRoleService(repo)

	// No stored row: catalog defaults, Auto-forward included.
	dto, err := svc.GetRolePermissions(ctx, 1, 9)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(dto.Pages, defaultExtensionPages()) || !reflect.DeepEqual(dto.Operations, defaultExtensionOperations()) {
		t.Errorf("no stored row: got %v / %v, want catalog defaults", dto.Pages, dto.Operations)
	}

	if err := svc.UpdateRolePermissions(ctx, 1, 9, &RolePermissionDTO{
		Pages:      map[string]bool{"dashboard": true, "message-forwarding": false},
		Operations: map[string]bool{"message-forwarding:update": true},
	}); err != nil {
		t.Fatal(err)
	}
	dto, err = svc.GetRolePermissions(ctx, 1, 9)
	if err != nil {
		t.Fatal(err)
	}
	if dto.Pages["message-forwarding"] || !dto.Operations["message-forwarding:update"] {
		t.Errorf("independent page/operation decisions not preserved: page=%v op=%v", dto.Pages["message-forwarding"], dto.Operations["message-forwarding:update"])
	}
	if len(dto.Pages) != len(defaultExtensionPages()) || len(dto.Operations) != len(defaultExtensionOperations()) {
		t.Errorf("reloaded role has %d pages / %d operations, want the full catalog", len(dto.Pages), len(dto.Operations))
	}
}

// The admin portal role editor offers exactly the server role catalog, except the server-only
// destiny page, which the editor never shows.
func TestRoleCatalogMatchesAdminPortalEditor(t *testing.T) {
	path := filepath.Join("..", "..", "..", "admin-portal", "src", "config", "extensionPermissionCatalog.ts")
	src, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		t.Skipf("admin portal catalog not present at %s", path)
	}
	if err != nil {
		t.Fatal(err)
	}
	re := regexp.MustCompile(`\{ key: '([^']+)', label: '[^']*', description: '[^']*', module: '[^']+' \}`)
	var editor []string
	for _, m := range re.FindAllStringSubmatch(string(src), -1) {
		editor = append(editor, m[1])
	}
	var server []string
	for k := range defaultExtensionPages() {
		if k != "destiny" {
			server = append(server, k)
		}
	}
	for k := range defaultExtensionOperations() {
		server = append(server, k)
	}
	sort.Strings(editor)
	sort.Strings(server)
	if !reflect.DeepEqual(editor, server) {
		t.Errorf("admin portal catalog keys\n%v\nserver role catalog keys\n%v", editor, server)
	}
	for _, k := range []string{"optInExtensionPageKeys = ['message-forwarding']", "optInExtensionOperationKeys = ['message-forwarding:update']"} {
		if !regexp.MustCompile(regexp.QuoteMeta(k)).MatchString(string(src)) {
			t.Errorf("admin portal catalog does not declare %s like the server", k)
		}
	}
}
