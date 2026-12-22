package migrations

import (
	"bytes"
	"database/sql/driver"
	"errors"
	"log"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// hashOf matches a bcrypt hash of the password.
type hashOf string

func (p hashOf) Match(v driver.Value) bool {
	hash, ok := v.(string)
	return ok && bcrypt.CompareHashAndPassword([]byte(hash), []byte(p)) == nil
}

func TestSeedAdminUser(t *testing.T) {
	const good = "synthetic-pass-1"
	for name, tc := range map[string]struct {
		admins   int
		password string
		created  bool
		dbErr    error
		wantErr  bool
	}{
		"existing admins stay unchanged":  {admins: 1, password: good},
		"existing admins, bad password":   {admins: 1, password: "short"},
		"no password creates no admin":    {},
		"short password is refused":       {password: "admin123", wantErr: true},
		"password over 72 bytes":          {password: strings.Repeat("x", 73), wantErr: true},
		"line break":                      {password: good + "\n", wantErr: true},
		"invalid UTF-8":                   {password: good + "\xff", wantErr: true},
		"failed insert":                   {password: good, created: true, dbErr: errors.New("synthetic"), wantErr: true},
		"supplied password creates admin": {password: good, created: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv(initialAdminPasswordEnv, tc.password)
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}),
				&gorm.Config{Logger: gormlogger.Discard})
			if err != nil {
				t.Fatal(err)
			}
			mock.ExpectQuery("SELECT count.* FROM `admin_users` WHERE is_super_admin = . OR role = .").WithArgs(true, "super_admin").
				WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(tc.admins))
			if tc.created {
				mock.ExpectBegin()
				insert := mock.ExpectExec("INSERT INTO `admin_users` .`created_at`,`updated_at`,`tenant_id`,`username`,`email`,`password_hash`,`display_name`,`role`,`is_super_admin`,`is_active`,").
					WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg(), nil, "admin", "admin@wa-plus.com", hashOf(tc.password),
						"System Administrator", "super_admin", true, true, nil, nil, nil)
				if tc.dbErr != nil {
					insert.WillReturnError(tc.dbErr)
					mock.ExpectRollback()
				} else {
					insert.WillReturnResult(sqlmock.NewResult(1, 1))
					mock.ExpectCommit()
				}
			}

			var out bytes.Buffer
			previous := log.Writer()
			log.SetOutput(&out)
			err = SeedAdminUser(db)
			log.SetOutput(previous)

			if (err != nil) != tc.wantErr {
				t.Fatalf("error = %v, want error %v", err, tc.wantErr)
			}
			if err != nil {
				out.WriteString(err.Error())
			}
			if tc.password != "" && strings.Contains(out.String(), tc.password) {
				t.Fatalf("the password was logged: %s", out.String())
			}
			if tc.admins == 0 && !tc.created && !strings.Contains(out.String(), initialAdminPasswordEnv) {
				t.Fatalf("the operator is not told what to set: %q", out.String())
			}
			// An unexpected insert also fails here or in SeedAdminUser.
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
