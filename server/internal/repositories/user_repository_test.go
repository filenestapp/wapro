package repositories

import (
	"context"
	"errors"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestWhatsAppProfileWritesOnlyRequestedFields(t *testing.T) {
	for _, test := range []struct {
		name    string
		missing bool
		version uint
	}{
		{name: "fresh identity with changed email"},
		{name: "moved or deleted seat", missing: true},
		{name: "credentials rotated", version: 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			conn, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(sqlmock.QueryMatcherEqual))
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			expected := &models.User{BaseModel: models.BaseModel{ID: 7}, TenantID: 3, ExternalID: "acct:7", Email: "old@example.test"}
			rows := sqlmock.NewRows([]string{"id", "tenant_id", "external_id", "status", "role", "email", "email_verified", "credential_version", "phone"})
			if !test.missing {
				rows.AddRow(7, 3, "acct:7", "active", "owner", "new@example.test", true, test.version, "keep")
			}
			mock.ExpectBegin()
			mock.ExpectQuery("SELECT * FROM `users` WHERE id = ? AND tenant_id = ? AND status = ? AND external_id = ? LIMIT ? FOR UPDATE").
				WithArgs(7, 3, "active", "acct:7", 1).WillReturnRows(rows)
			stale := test.missing || test.version != expected.CredentialVersion
			if stale {
				mock.ExpectRollback()
			} else {
				mock.ExpectExec("UPDATE `users` SET `updated_at`=?,`external_id`=?,`display_name`=? WHERE (id = ? AND tenant_id = ? AND status = ? AND external_id = ?) AND `id` = ?").
					WithArgs(sqlmock.AnyArg(), "seat", "New", 7, 3, "active", "acct:7", 7).WillReturnResult(sqlmock.NewResult(0, 1))
				mock.ExpectCommit()
			}
			name := "New"
			got, err := NewUserRepository(db).UpdateWhatsAppProfile(context.Background(), expected, WhatsAppProfileUpdate{DisplayName: &name, ClaimExternalID: "seat"})
			if stale {
				if !errors.Is(err, gorm.ErrRecordNotFound) || got != nil {
					t.Fatalf("stale write returned a user or unexpected error: %v", err)
				}
			} else {
				if err != nil {
					t.Fatal(err)
				}
				if got.Email != "new@example.test" || !got.EmailVerified || got.Role != "owner" || got.Phone != "keep" || got.DisplayName != name || got.ExternalID != "seat" {
					t.Fatal("profile did not preserve the current identity")
				}
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
