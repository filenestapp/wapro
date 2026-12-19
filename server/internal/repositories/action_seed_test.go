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

func TestSeedRolesForEmptyTenants(t *testing.T) {
	for _, scenario := range []string{"empty", "configured while waiting", "grant failed", "no candidates"} {
		t.Run(scenario, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}

			ids := sqlmock.NewRows([]string{"id"})
			if scenario != "no candidates" {
				ids.AddRow(17)
			}
			mock.ExpectQuery("SELECT .* FROM .tenants. WHERE is_active = .* AND NOT EXISTS .*whatsapp_roles WHERE tenant_id = tenants.id").
				WithArgs(true).WillReturnRows(ids)
			if scenario != "no candidates" {
				mock.ExpectQuery("SELECT .* FROM .common_actions. WHERE is_active = ").
					WithArgs(true).WillReturnRows(sqlmock.NewRows([]string{"id", "action_id"}).AddRow(11, "copy").AddRow(12, "other"))
				mock.ExpectBegin()
				mock.ExpectQuery("SELECT .* FROM .tenants. WHERE id = .* AND is_active = .* FOR UPDATE").
					WithArgs(17, true, 1).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(17))
				existing := int64(0)
				if scenario == "configured while waiting" {
					existing = 1
				}
				mock.ExpectQuery("SELECT count.* FROM .whatsapp_roles. WHERE tenant_id = ").
					WithArgs(17).WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(existing))
				if existing == 0 {
					mock.ExpectExec("INSERT INTO .whatsapp_roles.").
						WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg(), 17, "basic", "", true, true).
						WillReturnResult(sqlmock.NewResult(123, 1))
					grant := mock.ExpectExec("INSERT INTO .whatsapp_role_actions.").
						WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg(), 123, 11, 1)
					if scenario == "grant failed" {
						grant.WillReturnError(errors.New("grant failed"))
					} else {
						grant.WillReturnResult(sqlmock.NewResult(1, 1))
					}
				}
				if scenario == "grant failed" {
					mock.ExpectRollback()
				} else {
					mock.ExpectCommit()
				}
			}
			err = NewActionRepository(db).SeedRolesForEmptyTenants(context.Background(),
				[]models.WhatsAppRole{{Name: "basic", IsActive: true, IsDefault: true}},
				map[string][]string{"basic": {"copy", "disabled"}})
			if (err != nil) != (scenario == "grant failed") {
				t.Fatalf("unexpected seed result: %v", err)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
