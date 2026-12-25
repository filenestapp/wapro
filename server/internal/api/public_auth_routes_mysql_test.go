package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	applog "github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// publicAuthMailer keeps delivered messages in memory. Delivery is decided in a goroutine the
// service starts, so take waits on a signal instead of polling.
type publicAuthMailer struct {
	mu       sync.Mutex
	messages []services.MailMessage
	arrived  chan struct{}
}

func newPublicAuthMailer() *publicAuthMailer {
	return &publicAuthMailer{arrived: make(chan struct{}, 16)}
}

func (m *publicAuthMailer) Send(_ context.Context, msg services.MailMessage) error {
	m.mu.Lock()
	m.messages = append(m.messages, msg)
	m.mu.Unlock()
	select {
	case m.arrived <- struct{}{}:
	default:
	}
	return nil
}

// take waits for the message addressed to address; messages for other addresses stay queued.
func (m *publicAuthMailer) take(t *testing.T, address string) services.MailMessage {
	t.Helper()
	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	for {
		m.mu.Lock()
		for i, msg := range m.messages {
			if msg.To == address {
				m.messages = append(m.messages[:i], m.messages[i+1:]...)
				m.mu.Unlock()
				return msg
			}
		}
		m.mu.Unlock()
		select {
		case <-m.arrived:
		case <-timer.C:
			t.Fatalf("no mail reached %s", address)
		}
	}
}

func (m *publicAuthMailer) pending() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.messages)
}

// publicAuthCode reads the six digits out of an English code email.
func publicAuthCode(t *testing.T, msg services.MailMessage) string {
	t.Helper()
	const marker = "Your code: "
	i := strings.Index(msg.Text, marker)
	if i < 0 {
		t.Fatalf("no code in the message to %s", msg.To)
	}
	return msg.Text[i+len(marker) : i+len(marker)+6]
}

// publicAuthIdentities reports the context of each background delivery decision. The service
// cancels that context when the delivery is over, mailed or not.
type publicAuthIdentities struct {
	repositories.AuthIdentityRepository
	decisions chan context.Context
}

func (r *publicAuthIdentities) note(ctx context.Context) {
	// Only the background decision has a deadline; a request's own lookups have none.
	if _, background := ctx.Deadline(); background {
		r.decisions <- ctx
	}
}

func (r *publicAuthIdentities) AttachEmailTaken(ctx context.Context, email string, exceptAdminID uint) (bool, error) {
	r.note(ctx)
	return r.AuthIdentityRepository.AttachEmailTaken(ctx, email, exceptAdminID)
}

func (r *publicAuthIdentities) HasRecoverableIdentity(ctx context.Context, email string) (bool, error) {
	r.note(ctx)
	return r.AuthIdentityRepository.HasRecoverableIdentity(ctx, email)
}

// settle waits until the delivery started by the last accepted send-code request is over.
func (r *publicAuthIdentities) settle(t *testing.T) {
	t.Helper()
	timer := time.NewTimer(10 * time.Second)
	defer timer.Stop()
	select {
	case ctx := <-r.decisions:
		select {
		case <-ctx.Done():
		case <-timer.C:
			t.Fatal("the code delivery did not finish")
		}
	case <-timer.C:
		t.Fatal("no code delivery was decided")
	}
}

// publicAuthLogText returns the JSON log lines without the timestamp and the trace ID: both hold
// digit runs that can equal a six-digit code by chance.
func publicAuthLogText(t *testing.T, raw []byte) string {
	t.Helper()
	var out strings.Builder
	for _, line := range bytes.Split(bytes.TrimSpace(raw), []byte("\n")) {
		var entry map[string]any
		if err := json.Unmarshal(line, &entry); err != nil {
			t.Fatalf("not a JSON log line: %v", err)
		}
		delete(entry, "timestamp")
		delete(entry, "traceId")
		text, err := json.Marshal(entry)
		if err != nil {
			t.Fatal(err)
		}
		out.Write(text)
		out.WriteByte('\n')
	}
	return out.String()
}

// publicAuthGoogle answers Google for both sign-in routes without the network.
type publicAuthGoogle struct {
	identities map[string]services.GoogleIdentity
	tokens     map[string]string
	mu         sync.Mutex
	exchanges  [][3]string // authorization code, PKCE verifier and redirect URI as received
}

func (g *publicAuthGoogle) Verify(_ context.Context, idToken string) (*services.GoogleIdentity, error) {
	if idToken == "token-outage" {
		return nil, services.ErrGoogleUnavailable
	}
	id, ok := g.identities[idToken]
	if !ok {
		return nil, services.ErrGoogleTokenInvalid
	}
	return &id, nil
}

func (g *publicAuthGoogle) Exchange(_ context.Context, code, codeVerifier, redirectURI string) (string, error) {
	g.mu.Lock()
	g.exchanges = append(g.exchanges, [3]string{code, codeVerifier, redirectURI})
	g.mu.Unlock()
	if code == "code-outage" {
		return "", services.ErrGoogleUnavailable
	}
	return g.tokens[code], nil
}

// publicAuthLog receives what the standard logger prints during the test.
type publicAuthLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *publicAuthLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *publicAuthLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

type publicAuthReply struct {
	status   int
	header   http.Header
	body     string
	envelope struct {
		Code    json.RawMessage `json:"code"`
		Data    json.RawMessage `json:"data"`
		Message string          `json:"message"`
		Retry   int             `json:"retryAfterSeconds"`
	}
}

type publicAuthSession struct {
	User struct {
		ID            uint   `json:"id"`
		Email         string `json:"email"`
		Role          string `json:"role"`
		EmailVerified bool   `json:"emailVerified"`
	} `json:"user"`
	Tenant struct {
		ID uint `json:"id"`
	} `json:"tenant"`
	Token        string          `json:"token"`
	RefreshToken string          `json:"refreshToken"`
	AdminToken   string          `json:"adminToken"`
	Permissions  json.RawMessage `json:"permissions"`
}

// publicAuthLeaked reports a secret in the log. A numeric secret that is only part of a longer
// number, such as a trace ID or a timestamp, is not a disclosure.
func publicAuthLeaked(logged, secret string) bool {
	numeric := strings.Trim(secret, "0123456789") == ""
	for at := 0; ; {
		i := strings.Index(logged[at:], secret)
		if i < 0 {
			return false
		}
		start, end := at+i, at+i+len(secret)
		if !numeric || ((start == 0 || !publicAuthDigit(logged[start-1])) && (end == len(logged) || !publicAuthDigit(logged[end]))) {
			return true
		}
		at = end
	}
}

func publicAuthDigit(c byte) bool { return c >= '0' && c <= '9' }

// Use only an explicitly supplied disposable socket and a unique schema, like
// TestVerifiedPrincipalsMySQL. Mail is captured in memory and Google is answered by fakes.
func TestPublicAuthRoutesMySQL(t *testing.T) {
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("requires disposable WAPRO_TEST_MYSQL_SOCKET")
	}
	if info, err := os.Stat(socket); err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Fatal("expected a socket")
	}
	// The request logger writes every level to files in a private directory, which is what
	// is inspected afterwards. Failed and slow statements go there too, as in production.
	logDir := t.TempDir()
	serverLog := applog.New(applog.Config{Level: "DEBUG", EnableFile: true, LogDir: logDir, Environment: "production"})
	open := func(schema string) *gorm.DB {
		d, err := gorm.Open(mysql.Open("root@unix("+socket+")/"+schema+"?parseTime=true"), &gorm.Config{Logger: applog.NewGormLogger(serverLog), IgnoreRelationshipsWhenMigrating: true})
		if err != nil {
			t.Fatal(err)
		}
		conn, err := d.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		return d
	}
	root := open("")
	name := "public_auth_" + uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	// Every table the public auth routes reach: identities and workspaces, codes and the budget
	// row their transactions lock first, the admin credentials a reset revokes, and the plans.
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.User{}, &models.Tenant{}, &models.EmailVerificationCode{}, &models.AccountEmailBudget{}, &models.AdminUser{}, &models.AdminRole{}, &models.AdminSession{}, &models.AdminAPIKey{}, &models.Plan{}, &models.Subscription{}); err != nil {
		t.Fatal(err)
	}
	create := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	const (
		signupAddress     = "signup@example.test"
		ghostAddress      = "ghost@example.test"
		ghostResetAddress = "ghost-reset@example.test"
		typoAddress       = "typo@example.test"
		knownAddress      = "known@example.test"
		resetAddress      = "reset@example.test"
		freshAddress      = "fresh@example.test"
		deskAddress       = "desk@example.test"
		portalAddress     = "portal@example.test"
		staffAddress      = "staff@example.test"
	)
	const (
		signupPassword = "signup-passphrase-one"
		resetPassword  = "reset-passphrase-two"
	)
	known, resetWorkspace := models.Tenant{Code: "known", ExternalID: "known", IsActive: true}, models.Tenant{Code: "reset", ExternalID: "reset", IsActive: true}
	create(&known)
	create(&resetWorkspace)
	// A disabled owner still reserves its address.
	create(&models.User{TenantID: known.ID, ExternalID: "acct:known", Email: knownAddress, Role: "owner", Status: "inactive"})
	initial := "initial-passphrase-zero"
	hash, err := bcrypt.GenerateFromPassword([]byte(initial), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	owner := models.User{TenantID: resetWorkspace.ID, ExternalID: "acct:reset", Email: resetAddress, Role: "owner", Status: "active", EmailVerified: true, Password: string(hash)}
	create(&owner)
	admin := models.AdminUser{TenantID: &resetWorkspace.ID, Username: resetAddress, Email: resetAddress, Role: "admin", IsActive: true, PasswordHash: string(hash)}
	create(&admin)
	adminToken := uuid.NewString()
	create(&models.AdminSession{AdminUserID: admin.ID, Token: adminToken, IsActive: true, ExpiresAt: time.Now().Add(time.Hour)})

	identity := &publicAuthIdentities{repositories.NewAuthIdentityRepository(db), make(chan context.Context, 16)}
	auth := services.NewAuthService(repositories.NewUserRepository(db), repositories.NewTenantRepository(db), nil, uuid.NewString(), time.Hour, time.Hour, time.Minute)
	auth.SetIdentityRepository(identity)
	mail := newPublicAuthMailer()
	auth.SetEmailCodeService(services.NewEmailCodeService(identity, mail, uuid.NewString()), true)
	auth.SetRequireVerifiedEmail(true)
	auth.SetAdminRepositories(repositories.NewAdminUserRepository(db), repositories.NewAdminSessionRepository(db))
	// Google only vouches for a Workspace domain, so every fake identity carries one.
	google := &publicAuthGoogle{
		identities: map[string]services.GoogleIdentity{
			"token-fresh":  {Subject: "subject-fresh", Email: freshAddress, Name: "Fresh", HostedDomain: "example.test"},
			"token-signup": {Subject: "subject-signup", Email: signupAddress, HostedDomain: "example.test"},
			"token-staff":  {Subject: "subject-staff", Email: staffAddress, HostedDomain: "example.test"},
			"token-nobody": {Subject: "subject-nobody", Email: "nobody@example.test", HostedDomain: "example.test"},
			"token-desk":   {Subject: "subject-desk", Email: deskAddress, Name: "Desk", HostedDomain: "example.test"},
		},
		tokens: map[string]string{"code-desk": "token-desk", "code-unknown": "token-unknown"},
	}
	auth.SetGoogleAuth(google, google)
	admins := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db), repositories.NewAdminSessionRepository(db), repositories.NewTenantRepository(db), repositories.NewAdminAPIKeyRepository(db))
	cfg := &config.Config{}
	cfg.App.LocaleHeader = "Accept-Language"
	cfg.App.DefaultLocale = "en"
	cfg.Billing.DefaultTrialDays = 14
	billing := services.NewBillingService(repositories.NewBillingRepository(db), repositories.NewTenantRepository(db), repositories.NewUserRepository(db), nil, cfg)
	if err := billing.SeedDefaultPlans(context.Background()); err != nil {
		t.Fatal(err)
	}
	auth.SetBillingService(services.WithVerifiedEmailEntitlements(billing, auth))
	mode := gin.Mode()
	gin.SetMode(gin.TestMode)
	t.Cleanup(func() { gin.SetMode(mode) })
	// The standard logger is captured as well.
	std := &publicAuthLog{}
	previous := log.Writer()
	log.SetOutput(std)
	t.Cleanup(func() { log.SetOutput(previous) })
	translator := i18n.NewManager("en")
	for locale, texts := range i18n.DefaultLocales() {
		translator.LoadLocale(locale, texts)
	}
	router := NewRouter(Dependencies{Database: db, AuthService: auth, AdminAuthService: admins, Config: cfg, Translator: translator, Logger: serverLog})

	var secrets []string
	keep := func(values ...string) {
		for _, v := range values {
			if v != "" {
				secrets = append(secrets, v)
			}
		}
	}
	keep(signupAddress, ghostAddress, ghostResetAddress, typoAddress, knownAddress, resetAddress, freshAddress, deskAddress, portalAddress,
		signupPassword, resetPassword, initial, adminToken,
		// Values that only appear in refused requests, and what Google and the client exchange.
		"purpose@example.test", "not-the-password", "another-passphrase", "135790",
		"synthetic-verifier", "subject-fresh", "subject-signup", "subject-desk")

	// Random documentation addresses, because the rate limiter is shared by the whole process and
	// would otherwise count repeated runs together.
	network := uuid.New()
	var clients int
	call := func(method, path, body, token string) publicAuthReply {
		t.Helper()
		clients++
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		// With no proxy configured the socket address is the client address, so every request
		// has its own bucket in the per-IP route limits (10 to 30 a minute).
		req.RemoteAddr = fmt.Sprintf("[2001:db8:%x:%x:%x::%x]:40000", network[0:2], network[2:4], network[4:6], clients)
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		var reply publicAuthReply
		reply.status, reply.header, reply.body = rec.Code, rec.Header(), rec.Body.String()
		if err := json.Unmarshal([]byte(reply.body), &reply.envelope); err != nil {
			t.Fatalf("%s %s: not the JSON envelope: %v: %s", method, path, err, reply.body)
		}
		return reply
	}
	post := func(path, body string) publicAuthReply { return call(http.MethodPost, path, body, "") }
	// Success answers code 0, other numeric envelopes repeat the status, and contract errors
	// carry a string code with only a message (plus retryAfterSeconds for a cooldown).
	expect := func(step string, reply publicAuthReply, status int, code, message string) publicAuthReply {
		t.Helper()
		if reply.status != status {
			t.Fatalf("%s: got %d, want %d: %s", step, reply.status, status, reply.body)
		}
		want := strconv.Itoa(status)
		switch {
		case status == http.StatusOK:
			want = "0"
		case code != "":
			want = strconv.Quote(code)
		}
		if string(reply.envelope.Code) != want {
			t.Fatalf("%s: code %s, want %s: %s", step, reply.envelope.Code, want, reply.body)
		}
		switch {
		case status == http.StatusOK:
			if len(reply.envelope.Data) == 0 || string(reply.envelope.Data) == "null" {
				t.Fatalf("%s: success without data: %s", step, reply.body)
			}
		case code != "":
			if len(reply.envelope.Data) != 0 || reply.envelope.Message != message {
				t.Fatalf("%s: unexpected contract envelope: %s", step, reply.body)
			}
		default:
			if string(reply.envelope.Data) != "null" || reply.envelope.Message == "" || (message != "" && reply.envelope.Message != message) {
				t.Fatalf("%s: unexpected numeric envelope: %s", step, reply.body)
			}
		}
		return reply
	}
	sendCode := func(address, purpose string) publicAuthReply {
		reply := post("/api/auth/email/send-code", fmt.Sprintf(`{"email":%q,"purpose":%q,"locale":"en"}`, address, purpose))
		if reply.status == http.StatusOK {
			identity.settle(t)
		}
		return reply
	}
	delivered := func(step string, reply publicAuthReply) {
		t.Helper()
		var data struct {
			Sent    bool `json:"sent"`
			Expires int  `json:"expiresInSeconds"`
			Resend  int  `json:"resendAfterSeconds"`
		}
		if err := json.Unmarshal(reply.envelope.Data, &data); err != nil || !data.Sent || data.Expires != 600 || data.Resend != 60 {
			t.Fatalf("%s: unexpected data: %s", step, reply.body)
		}
	}
	session := func(step string, reply publicAuthReply) publicAuthSession {
		t.Helper()
		var s publicAuthSession
		if err := json.Unmarshal(reply.envelope.Data, &s); err != nil {
			t.Fatalf("%s: not a session: %v: %s", step, err, reply.body)
		}
		if s.Token == "" || s.RefreshToken == "" || s.Tenant.ID == 0 || s.User.ID == 0 || !strings.Contains(string(s.Permissions), `"pages"`) {
			t.Fatalf("%s: incomplete session: %s", step, reply.body)
		}
		keep(s.Token, s.RefreshToken, s.AdminToken)
		return s
	}
	// verification calls a secured route with the extension token.
	verification := func(step, token string, status int) {
		t.Helper()
		reply := expect(step, call(http.MethodGet, "/api/auth/email/verification", "", token), status, "", "")
		if status == http.StatusOK && !strings.Contains(string(reply.envelope.Data), `"emailVerified":true`) {
			t.Fatalf("%s: unexpected data: %s", step, reply.body)
		}
	}
	const sendCodePath, registerPath, loginPath, resetPath = "/api/auth/email/send-code", "/api/auth/register", "/api/auth/login", "/api/auth/password/reset"
	const (
		invalidCode     = "The verification code is incorrect."
		invalidPurpose  = "Unsupported verification purpose."
		cooldownMessage = "A code was sent recently. Please wait before requesting another."
		alreadyTaken    = "Email is already registered"
		weakPassword    = "password must be at least 8 characters"
		wrongLogin      = "Invalid email or password"
	)

	// send-code: the answer is the same for every address, and only an eligible one is mailed.
	first := expect("send-code", sendCode(signupAddress, "register"), http.StatusOK, "", "")
	delivered("send-code", first)
	signupCode := publicAuthCode(t, mail.take(t, signupAddress))
	keep(signupCode)

	// The cooldown is per address across both purposes and ignores letter case.
	cool := expect("cooldown", sendCode("SIGNUP@Example.test", "reset_password"), http.StatusTooManyRequests, "RESEND_COOLDOWN", cooldownMessage)
	if cool.envelope.Retry < 1 || cool.envelope.Retry > 60 || cool.header.Get("Retry-After") != strconv.Itoa(cool.envelope.Retry) {
		t.Fatalf("cooldown: retry after %d, header %q", cool.envelope.Retry, cool.header.Get("Retry-After"))
	}

	expect("missing purpose", post(sendCodePath, `{"email":"purpose@example.test"}`), http.StatusBadRequest, "INVALID_PURPOSE", invalidPurpose)
	expect("reserved purpose", sendCode("purpose@example.test", "verify_email"), http.StatusBadRequest, "INVALID_PURPOSE", invalidPurpose)
	expect("unknown purpose", sendCode("purpose@example.test", "login"), http.StatusBadRequest, "INVALID_PURPOSE", invalidPurpose)
	expect("malformed address", sendCode("not-an-address", "register"), http.StatusBadRequest, "", "")
	expect("missing address", post(sendCodePath, `{"purpose":"register"}`), http.StatusBadRequest, "", "")

	knownReply := expect("send-code to a reserved address", sendCode(knownAddress, "register"), http.StatusOK, "", "")
	ghostReply := expect("send-code to an unknown address", sendCode(ghostAddress, "register"), http.StatusOK, "", "")
	if knownReply.body != ghostReply.body {
		t.Fatalf("send-code differs by address: %s vs %s", knownReply.body, ghostReply.body)
	}
	delivered("send-code to an unknown address", ghostReply)
	keep(publicAuthCode(t, mail.take(t, ghostAddress)))
	ghostReset := expect("reset code for an unknown address", sendCode(ghostResetAddress, "reset_password"), http.StatusOK, "", "")
	if left := mail.pending(); left != 0 {
		t.Fatalf("%d message(s) reached a reserved or an unknown address", left)
	}
	if ghostReset.body != ghostReply.body {
		t.Fatalf("send-code differs by purpose: %s vs %s", ghostReset.body, ghostReply.body)
	}

	// A signup that fails while it is stored leaves nothing behind and shows no database detail.
	// The same request works afterwards.
	failedSignup := func(step, path, body, message string) {
		t.Helper()
		state := func() string {
			t.Helper()
			var all strings.Builder
			for _, table := range []string{"tenants", "users", "admin_users", "admin_sessions", "subscriptions", "email_verification_codes", "account_email_budgets"} {
				var rows []map[string]any
				if err := db.Table(table).Order("1").Find(&rows).Error; err != nil {
					t.Fatal(err)
				}
				fmt.Fprintln(&all, table, len(rows), rows)
			}
			return all.String()
		}
		before := state()
		// The subscription is the last write, so everything else is already stored by then.
		if err := db.Exec("CREATE TRIGGER fail_signup BEFORE INSERT ON subscriptions FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected'").Error; err != nil {
			t.Fatal(err)
		}
		reply := post(path, body)
		if err := db.Exec("DROP TRIGGER fail_signup").Error; err != nil {
			t.Fatal(err)
		}
		expect(step, reply, http.StatusInternalServerError, "", message)
		if state() != before {
			t.Fatalf("%s: stored data changed", step)
		}
	}
	const internalError, portalError = "Something went wrong. Please try again later.", "Failed to register workspace"

	// register with codes required
	registerBody := fmt.Sprintf(`{"email":"Signup@Example.test","password":%q,"code":%q,"displayName":"Signup Owner","workspaceName":"Signup Workspace","locale":"en"}`, signupPassword, signupCode)
	failedSignup("register while storing fails", registerPath, registerBody, internalError)
	created := session("register", expect("register", post(registerPath, registerBody), http.StatusOK, "", ""))
	if created.User.Email != signupAddress || created.User.Role != "owner" || !created.User.EmailVerified || created.AdminToken == "" {
		t.Fatalf("register: unexpected session: %+v", created)
	}
	verification("secured route with a fresh token", created.Token, http.StatusOK)

	// A wrong code fails and leaves the issuance usable; a successful signup spends it.
	expect("second signup code", sendCode(typoAddress, "register"), http.StatusOK, "", "")
	typoCode := publicAuthCode(t, mail.take(t, typoAddress))
	wrongCode := "000000"
	if wrongCode == typoCode {
		wrongCode = "111111"
	}
	keep(typoCode, wrongCode)
	expect("register with a wrong code", post(registerPath, fmt.Sprintf(`{"email":%q,"password":%q,"code":%q}`, typoAddress, signupPassword, wrongCode)), http.StatusBadRequest, "INVALID_CODE", invalidCode)
	expect("register with a missing code", post(registerPath, fmt.Sprintf(`{"email":%q,"password":%q}`, ghostAddress, signupPassword)), http.StatusBadRequest, "INVALID_CODE", invalidCode)
	expect("register with a weak password", post(registerPath, fmt.Sprintf(`{"email":%q,"password":"short","code":%q}`, ghostAddress, typoCode)), http.StatusBadRequest, "", weakPassword)
	session("register after a wrong code", expect("register after a wrong code", post(registerPath, fmt.Sprintf(`{"email":%q,"password":%q,"code":%q}`, typoAddress, signupPassword, typoCode)), http.StatusOK, "", ""))
	var spent models.EmailVerificationCode
	if err := db.Where("email = ? AND purpose = ?", typoAddress, models.EmailCodePurposeRegister).Take(&spent).Error; err != nil || spent.ConsumedAt == nil {
		t.Fatalf("the signup did not spend its code: err %v", err)
	}
	// The address is checked before the code, so a repeated request reports the address.
	expect("repeat a finished signup", post(registerPath, fmt.Sprintf(`{"email":%q,"password":%q,"code":%q}`, typoAddress, signupPassword, typoCode)), http.StatusConflict, "", alreadyTaken)
	expect("register an existing address", post(registerPath, fmt.Sprintf(`{"email":%q,"password":%q,"code":"135790"}`, signupAddress, signupPassword)), http.StatusConflict, "", alreadyTaken)
	expect("register a disabled owner's address", post(registerPath, fmt.Sprintf(`{"email":%q,"password":%q,"code":"135790"}`, knownAddress, signupPassword)), http.StatusConflict, "", alreadyTaken)

	// The Admin Portal has its own registration route.
	expect("portal signup code", sendCode(portalAddress, "register"), http.StatusOK, "", "")
	portalCode := publicAuthCode(t, mail.take(t, portalAddress))
	keep(portalCode)
	portalBody := fmt.Sprintf(`{"email":%q,"password":%q,"code":%q}`, portalAddress, signupPassword, portalCode)
	failedSignup("portal register while storing fails", "/admin/register", portalBody, portalError)
	var portal struct {
		Token        string `json:"token"`
		ExtensionJWT string `json:"extensionJwt"`
	}
	if err := json.Unmarshal(expect("portal register", post("/admin/register", portalBody), http.StatusOK, "", "").envelope.Data, &portal); err != nil || portal.Token == "" || portal.ExtensionJWT == "" {
		t.Fatalf("portal register: incomplete session: %v", err)
	}
	keep(portal.Token, portal.ExtensionJWT)
	verification("secured route after a portal signup", portal.ExtensionJWT, http.StatusOK)

	// login
	expect("login with a wrong password", post(loginPath, fmt.Sprintf(`{"email":%q,"password":"not-the-password"}`, signupAddress)), http.StatusUnauthorized, "", wrongLogin)
	expect("login with a malformed address", post(loginPath, `{"email":"not-an-address","password":"x"}`), http.StatusBadRequest, "", "")
	signedIn := session("login", expect("login", post(loginPath, fmt.Sprintf(`{"email":%q,"password":%q}`, signupAddress, signupPassword)), http.StatusOK, "", ""))
	if signedIn.User.ID != created.User.ID || signedIn.Tenant.ID != created.Tenant.ID || signedIn.AdminToken != "" {
		t.Fatalf("login: unexpected session: %+v", signedIn)
	}

	// password/reset
	oldToken, _, err := auth.GenerateTokenWithExpiry(owner.ID, resetWorkspace.ID)
	if err != nil {
		t.Fatal(err)
	}
	keep(oldToken)
	verification("secured route before the reset", oldToken, http.StatusOK)
	if reply := call(http.MethodGet, "/admin/me", "", adminToken); reply.status != http.StatusOK {
		t.Fatalf("admin session before the reset: %d: %s", reply.status, reply.body)
	}
	expect("send reset code", sendCode(resetAddress, "reset_password"), http.StatusOK, "", "")
	resetCode := publicAuthCode(t, mail.take(t, resetAddress))
	wrongCode = "000000"
	if wrongCode == resetCode {
		wrongCode = "111111"
	}
	keep(resetCode, wrongCode)
	reset := func(code, password string) publicAuthReply {
		return post(resetPath, fmt.Sprintf(`{"email":%q,"code":%q,"newPassword":%q}`, resetAddress, code, password))
	}
	expect("reset with a wrong code", reset(wrongCode, resetPassword), http.StatusBadRequest, "INVALID_CODE", invalidCode)
	expect("reset with a weak password", reset(resetCode, "short"), http.StatusBadRequest, "", weakPassword)
	if done := expect("reset", reset(resetCode, resetPassword), http.StatusOK, "", ""); !strings.Contains(string(done.envelope.Data), `"reset":true`) {
		t.Fatalf("reset: unexpected data: %s", done.body)
	}
	expect("reset with a spent code", reset(resetCode, "another-passphrase"), http.StatusBadRequest, "INVALID_CODE", invalidCode)
	verification("secured route after the reset", oldToken, http.StatusUnauthorized)
	if reply := call(http.MethodGet, "/admin/me", "", adminToken); reply.status != http.StatusUnauthorized || !strings.Contains(reply.body, "Invalid or expired token") {
		t.Fatalf("admin session after the reset: %d: %s", reply.status, reply.body)
	}
	expect("login with the previous password", post(loginPath, fmt.Sprintf(`{"email":%q,"password":%q}`, resetAddress, initial)), http.StatusUnauthorized, "", wrongLogin)
	afterReset := session("login with the new password", expect("login with the new password", post(loginPath, fmt.Sprintf(`{"email":%q,"password":%q}`, resetAddress, resetPassword)), http.StatusOK, "", ""))
	verification("secured route with a token from after the reset", afterReset.Token, http.StatusOK)

	// Sign-in to an inactive seat (contract §4.1 item 3).
	setStatus := func(status string) {
		t.Helper()
		if err := db.Model(&models.User{}).Where("email = ?", resetAddress).Update("status", status).Error; err != nil {
			t.Fatal(err)
		}
	}
	setStatus("inactive")
	expect("login to an inactive seat", post(loginPath, fmt.Sprintf(`{"email":%q,"password":%q}`, resetAddress, resetPassword)), http.StatusForbidden, "SEAT_DISABLED", "Your seat is inactive. Please contact your administrator.")
	refused := expect("login to an inactive seat with a wrong password", post(loginPath, fmt.Sprintf(`{"email":%q,"password":"not-the-password"}`, resetAddress)), http.StatusUnauthorized, "", wrongLogin)
	unknown := expect("login with an unknown address", post(loginPath, `{"email":"nobody@example.test","password":"not-the-password"}`), http.StatusUnauthorized, "", wrongLogin)
	if refused.body != unknown.body {
		t.Fatalf("login answers: %s vs %s", refused.body, unknown.body)
	}
	setStatus("active")

	// google and google/exchange
	freshBody := `{"idToken":"token-fresh","workspaceName":"Fresh Workspace","locale":"en"}`
	failedSignup("google while storing fails", "/api/auth/google", freshBody, internalError)
	fresh := session("google new account", expect("google new account", post("/api/auth/google", freshBody), http.StatusOK, "", ""))
	if fresh.User.Email != freshAddress || fresh.User.Role != "owner" || !fresh.User.EmailVerified || fresh.AdminToken == "" {
		t.Fatalf("google: unexpected session: %+v", fresh)
	}
	keep("token-fresh", "token-signup", "token-desk", "code-desk", "code-unknown")
	again := session("google linked account", expect("google linked account", post("/api/auth/google", `{"idToken":"token-fresh"}`), http.StatusOK, "", ""))
	if again.User.ID != fresh.User.ID || again.Tenant.ID != fresh.Tenant.ID {
		t.Fatalf("google: a second sign-in created another account: %+v", again)
	}
	linked := session("google links a password account", expect("google links a password account", post("/api/auth/google", `{"idToken":"token-signup"}`), http.StatusOK, "", ""))
	if linked.User.ID != created.User.ID || linked.Tenant.ID != created.Tenant.ID || linked.AdminToken == "" {
		t.Fatalf("google link: unexpected session: %+v", linked)
	}
	expect("google with a rejected token", post("/api/auth/google", `{"idToken":"bogus"}`), http.StatusUnauthorized, "GOOGLE_TOKEN_INVALID", "Google sign-in failed. Please try again.")
	expect("google during an outage", post("/api/auth/google", `{"idToken":"token-outage"}`), http.StatusServiceUnavailable, "GOOGLE_UNAVAILABLE", "Google sign-in is temporarily unavailable. Please try again later.")
	expect("google without a token", post("/api/auth/google", `{}`), http.StatusBadRequest, "", "")

	// The Admin Portal signs in existing admins with Google and creates nothing.
	const portalGoogle = "/admin/auth/google"
	keep("token-staff", "token-nobody", "subject-staff", "subject-nobody", staffAddress)
	staff := models.AdminUser{TenantID: &created.Tenant.ID, Username: "staff", Email: staffAddress, Role: "viewer", IsActive: true, PasswordHash: "x"}
	create(&staff)
	count := func() (n [2]int64) {
		t.Helper()
		for i, model := range []any{&models.Tenant{}, &models.User{}} {
			if err := db.Model(model).Count(&n[i]).Error; err != nil {
				t.Fatal(err)
			}
		}
		return n
	}
	before := count()
	portalSession := func(step, token, email string) {
		t.Helper()
		reply := expect(step, post(portalGoogle, fmt.Sprintf(`{"idToken":%q}`, token)), http.StatusOK, "", "")
		var s struct {
			Token string `json:"token"`
			User  struct {
				Email      string `json:"email"`
				TenantCode string `json:"tenantCode"`
			} `json:"user"`
			Permissions []string  `json:"permissions"`
			ExpiresAt   time.Time `json:"expiresAt"`
		}
		if err := json.Unmarshal(reply.envelope.Data, &s); err != nil || s.Token == "" || s.User.Email != email || s.User.TenantCode == "" || s.Permissions == nil || !s.ExpiresAt.After(time.Now()) {
			t.Fatalf("%s: unexpected session: %v: %s", step, err, reply.body)
		}
		keep(s.Token)
		if me := call(http.MethodGet, "/admin/me", "", s.Token); me.status != http.StatusOK || !strings.Contains(me.body, email) {
			t.Fatalf("%s: the session does not work: %d: %s", step, me.status, me.body)
		}
		var stored models.AdminSession
		if err := db.Preload("AdminUser").Where("token = ?", s.Token).Take(&stored).Error; err != nil || stored.IPAddress == "" || stored.AdminUser.LastLoginAt == nil {
			t.Fatalf("%s: incomplete session row: %v", step, err)
		}
	}
	portalSession("portal google owner", "token-signup", signupAddress)
	portalSession("portal google added admin", "token-staff", staffAddress)
	const noAccess = "This Google account has no Admin Portal access."
	expect("portal google unknown account", post(portalGoogle, `{"idToken":"token-nobody"}`), http.StatusForbidden, "NO_ADMIN_ACCESS", noAccess)
	if err := db.Model(&staff).Update("is_active", false).Error; err != nil {
		t.Fatal(err)
	}
	expect("portal google inactive admin", post(portalGoogle, `{"idToken":"token-staff"}`), http.StatusForbidden, "", "Account or workspace is inactive")
	if err := db.Model(&staff).Updates(map[string]any{"is_active": true, "is_super_admin": true}).Error; err != nil {
		t.Fatal(err)
	}
	expect("portal google platform admin", post(portalGoogle, `{"idToken":"token-staff"}`), http.StatusForbidden, "NO_ADMIN_ACCESS", noAccess)
	expect("portal google with a rejected token", post(portalGoogle, `{"idToken":"bogus"}`), http.StatusUnauthorized, "GOOGLE_TOKEN_INVALID", "Google sign-in failed. Please try again.")
	expect("portal google without a token", post(portalGoogle, `{}`), http.StatusBadRequest, "", "")
	if after := count(); after != before {
		t.Fatalf("portal google created rows: %v, want %v", after, before)
	}

	const exchangePath = "/api/auth/google/exchange"
	const loopback = `,"codeVerifier":"synthetic-verifier","redirectUri":"http://127.0.0.1:53682/callback","locale":"en"}`
	desk := session("exchange new account", expect("exchange new account", post(exchangePath, `{"code":"code-desk"`+loopback), http.StatusOK, "", ""))
	if desk.User.Email != deskAddress || desk.User.Role != "owner" || !desk.User.EmailVerified || desk.AdminToken == "" {
		t.Fatalf("exchange: unexpected session: %+v", desk)
	}
	deskAgain := session("exchange linked account", expect("exchange linked account", post(exchangePath, `{"code":"code-desk"`+loopback), http.StatusOK, "", ""))
	if deskAgain.User.ID != desk.User.ID {
		t.Fatalf("exchange: a second sign-in created another account: %+v", deskAgain)
	}
	google.mu.Lock()
	exchanges := append([][3]string(nil), google.exchanges...)
	google.mu.Unlock()
	if len(exchanges) != 2 || exchanges[0] != [3]string{"code-desk", "synthetic-verifier", "http://127.0.0.1:53682/callback"} || exchanges[1] != exchanges[0] {
		t.Fatalf("exchange: unexpected authorization requests: %v", exchanges)
	}
	expect("exchange with a rejected token", post(exchangePath, `{"code":"code-unknown"`+loopback), http.StatusUnauthorized, "GOOGLE_TOKEN_INVALID", "Google sign-in failed. Please try again.")
	outage := expect("exchange during an outage", post(exchangePath, `{"code":"code-outage"`+loopback), http.StatusServiceUnavailable, "GOOGLE_UNAVAILABLE", "Google sign-in is temporarily unavailable. Please try again later.")
	if outage.envelope.Retry != 0 || outage.header.Get("Retry-After") != "" {
		t.Fatal("exchange during an outage: unexpected retry time")
	}
	expect("exchange with a public redirect", post(exchangePath, `{"code":"code-desk","codeVerifier":"synthetic-verifier","redirectUri":"https://desktop.example.test/callback"}`), http.StatusBadRequest, "INVALID_REDIRECT_URI", "Redirect URI must be a loopback address.")
	expect("exchange without a verifier", post(exchangePath, `{"code":"code-desk","redirectUri":"http://127.0.0.1:53682/callback"}`), http.StatusBadRequest, "", "")
	google.mu.Lock()
	exchanged := len(google.exchanges)
	google.mu.Unlock()
	if exchanged != 4 {
		t.Fatalf("exchange: %d authorization codes reached the exchanger, want 4", exchanged)
	}
	if left := mail.pending(); left != 0 {
		t.Fatalf("%d unexpected message(s) were delivered", left)
	}

	// Nothing a request carried reaches the server log: not the request logger's files, not
	// the standard logger.
	var out bytes.Buffer
	files, err := filepath.Glob(filepath.Join(logDir, "*.log"))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		out.WriteString(publicAuthLogText(t, raw))
	}
	logged := strings.ToLower(out.String() + std.String())
	if !strings.Contains(logged, registerPath) || !strings.Contains(logged, resetPath) {
		t.Fatal("the request log was not captured")
	}
	for _, secret := range secrets {
		if publicAuthLeaked(logged, strings.ToLower(secret)) {
			t.Errorf("the server log contains %q", secret)
		}
	}
}
