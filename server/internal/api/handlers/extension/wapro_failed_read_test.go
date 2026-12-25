package extension

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// codeStore answers every command of the client with the given Redis reply.
func codeStore(t *testing.T, reply string) *redis.Client {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				for buf := make([]byte, 4096); ; {
					if _, err := conn.Read(buf); err != nil {
						return
					}
					if _, err := conn.Write([]byte(reply)); err != nil {
						return
					}
				}
			}()
		}
	}()
	client := redis.NewClient(&redis.Options{Addr: listener.Addr().String(), MaxRetries: -1})
	t.Cleanup(func() { client.Close() })
	return client
}

func TestWhatsAppCodeSignInAnswersAFailedReadAsAServerError(t *testing.T) {
	gin.SetMode(gin.TestMode)
	lost := errors.New("read users: connection lost")
	const (
		send, verify = "/send", "/verify"
		general      = "Something went wrong. Please try again later."
		newCode      = "Something went wrong. Please request a new code."
		accepted     = ":1\r\n"
	)
	for _, tc := range []struct {
		name, path string
		readErr    error // of the account by its phone number
		store      string
		tenants    repositories.TenantRepository
		want       int
		message    string
	}{
		{"send, account read fails", send, lost, "", oneTenant{}, 500, general},
		{"send, no account", send, gorm.ErrRecordNotFound, "", oneTenant{}, 404, "User not found"},
		{"verify, account read fails", verify, lost, "", oneTenant{}, 500, general},
		{"verify, no account", verify, gorm.ErrRecordNotFound, "", oneTenant{}, 404, "User not found"},
		{"verify, code store fails", verify, nil, "-ERR connection lost\r\n", oneTenant{}, 500, newCode},
		{"verify, no code", verify, nil, ":0\r\n", oneTenant{}, 400, "OTP expired or invalid"},
		{"verify, workspace read fails", verify, nil, accepted, workspaceReads{err: lost}, 500, newCode},
		{"verify, workspace inactive", verify, nil, accepted, workspaceReads{err: gorm.ErrRecordNotFound}, 400, "OTP expired or invalid"},
		{"verify, works", verify, nil, accepted, oneTenant{}, 200, `"token"`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{Logger: logger.Discard})
			if err != nil {
				t.Fatal(err)
			}
			byPhone := mock.ExpectQuery("SELECT \\* FROM `users` WHERE phone = ")
			if tc.readErr != nil {
				byPhone.WillReturnError(tc.readErr)
			} else {
				account := func() *sqlmock.Rows {
					return sqlmock.NewRows([]string{"id", "tenant_id", "external_id", "phone", "status"}).AddRow(7, 3, "1000@c.us", "1000", "active")
				}
				byPhone.WillReturnRows(account())
				if tc.store == accepted {
					mock.ExpectQuery("SELECT \\* FROM `users` WHERE id = ").WillReturnRows(account())
				}
			}
			var store *redis.Client
			if tc.store != "" {
				store = codeStore(t, tc.store)
			}
			auth := services.NewAuthService(repositories.NewUserRepository(db), tc.tenants, nil, "secret", time.Hour, time.Hour, time.Minute)
			translator := i18n.NewManager("en")
			translator.LoadLocale("en", i18n.DefaultLocales()["en"])
			h := NewWaproAuthHandler(db, auth, translator, nil, store)
			engine := gin.New()
			engine.POST(send, h.SendOTP)
			engine.POST(verify, h.VerifyOTP)
			w := httptest.NewRecorder()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			engine.ServeHTTP(w, httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(`{"phone":"+1000","code":"123456"}`)).WithContext(ctx))
			body := w.Body.String()
			if w.Code != tc.want || !strings.Contains(body, tc.message) || strings.Contains(body, "connection lost") {
				t.Fatalf("got %d %s, want %d %s", w.Code, body, tc.want, tc.message)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
