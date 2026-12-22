package migrations

import (
	"bytes"
	"database/sql/driver"
	"log"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// hashes records the bcrypt hashes among the inserted values.
type hashes struct{ found *[]string }

func (h hashes) Match(v driver.Value) bool {
	if s, ok := v.(string); ok && strings.HasPrefix(s, "$2") {
		*h.found = append(*h.found, s)
	}
	return true
}

func TestSeedAdminUser(t *testing.T) {
	const good = "synthetic-pass-1"
	for name, tc := range map[string]struct {
		admins   int
		password string
		created  bool
		wantErr  bool
	}{
		"existing admins stay unchanged":  {admins: 1, password: good},
		"existing admins, bad password":   {admins: 1, password: "short"},
		"no password creates no admin":    {},
		"short password is refused":       {password: "admin123", wantErr: true},
		"password over 72 bytes":          {password: strings.Repeat("x", 73), wantErr: true},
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
			mock.ExpectQuery("SELECT count").WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(tc.admins))
			var found []string
			if tc.created {
				args := make([]driver.Value, 13) // the columns of admin_users
				for i := range args {
					args[i] = hashes{&found}
				}
				mock.ExpectBegin()
				mock.ExpectExec("INSERT INTO `admin_users`").WithArgs(args...).WillReturnResult(sqlmock.NewResult(1, 1))
				mock.ExpectCommit()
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
			if tc.created && (len(found) != 1 || bcrypt.CompareHashAndPassword([]byte(found[0]), []byte(tc.password)) != nil) {
				t.Fatal("the stored hash does not match the supplied password")
			}
		})
	}
}
