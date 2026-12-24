// Package integrations stores the external systems of a workspace and runs the requests defined for
// them. Section 4.4 of docs/COMMERCIAL_CONTRACT.md describes what it does.
package integrations

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/netguard"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

const (
	ScopePersonal = "personal"
	ScopeTeam     = "team"

	AuthNone   = "none"
	AuthAPIKey = "api_key"
	AuthBearer = "bearer"
	AuthBasic  = "basic"
	AuthOAuth2 = "oauth2" // client credentials grant
	InHeader   = "header"
	InQuery    = "query"

	KindRead  = "read"
	KindWrite = "write"

	maxConnections = 50
	maxActions     = 200
	maxRunsPage    = 100
	maxBaseURL     = 500
	runRetention   = 30 * 24 * time.Hour
	recordTimeout  = 5 * time.Second

	// resultUnknown is stored before the request is sent. It stays when the server stops during the run.
	resultUnknown = "unknown"

	defaultTimeout = 30
	minTimeout     = 5
	// MaxTimeout is the longest time, in seconds, that an action may take.
	MaxTimeout = 270
)

var (
	ErrUnavailable = errors.New("integrations are not set up on this server")
	ErrStopping    = errors.New("the server is stopping")
	ErrNotFound    = errors.New("the connection or action does not exist")
	ErrForbidden   = errors.New("you cannot change this connection or its actions")
	ErrChanged     = errors.New("it was changed in the meantime")
	ErrLimit       = repositories.ErrIntegrationLimit
)

// InputError says what is wrong with a request. Its text can name a field or
// placeholder that was sent, but never repeats a value.
type InputError struct{ text string }

func (e *InputError) Error() string { return e.text }

func invalid(format string, args ...any) error { return &InputError{fmt.Sprintf(format, args...)} }

// RateError means that too many runs were started or have not ended. Wait is when to try again.
type RateError struct{ Wait time.Duration }

func (e *RateError) Error() string { return "too many runs" }

// RunError means that the external request failed.
type RunError struct {
	RunID          string
	Type           string
	UpstreamStatus *int
	Retryable      bool
}

func (e *RunError) Error() string { return "integration run failed: " + e.Type }

// Caller is the signed-in user of a request.
type Caller struct {
	TenantID, UserID uint
	Owner            bool // of the workspace
	CanEdit          bool // has credentials:update
}

func (c Caller) mayEdit(team bool) bool { return c.CanEdit && (!team || c.Owner) }

type Auth struct {
	Type     string `json:"type"`
	In       string `json:"in,omitempty"`
	Name     string `json:"name,omitempty"`
	Username string `json:"username,omitempty"`

	// Only of oauth2. Params are extra fields of the token request, visible to whoever can edit.
	TokenURL string            `json:"tokenUrl,omitempty"`
	ClientID string            `json:"clientId,omitempty"`
	Scope    string            `json:"scope,omitempty"`
	Scheme   string            `json:"scheme,omitempty"`
	Params   map[string]string `json:"params,omitempty"`
}

// oauth2Settings are the parts of Auth that have no column of their own.
type oauth2Settings struct {
	TokenURL string            `json:"tokenUrl"`
	Scope    string            `json:"scope,omitempty"`
	Scheme   string            `json:"scheme"`
	Params   map[string]string `json:"params,omitempty"`
}

type Secret struct {
	Value string `json:"value"`
}

type ConnectionInput struct {
	Name    string  `json:"name"`
	Scope   string  `json:"scope"`
	BaseURL string  `json:"baseUrl"`
	Auth    Auth    `json:"auth"`
	Secret  *Secret `json:"secret"`
	Version uint    `json:"version"`
}

// Connection is what clients get. Those who cannot edit it get only its name and scope.
type Connection struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Scope    string `json:"scope"`
	Editable bool   `json:"editable"`
	*ConnectionDetails
}

type ConnectionDetails struct {
	BaseURL   string    `json:"baseUrl"`
	Auth      Auth      `json:"auth"`
	HasSecret bool      `json:"hasSecret"`
	Version   uint      `json:"version"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type ActionInput struct {
	ConnectionID   string            `json:"connectionId"`
	Name           string            `json:"name"`
	Kind           string            `json:"kind"`
	Request        Request           `json:"request"`
	Output         map[string]string `json:"output"`
	TimeoutSeconds int               `json:"timeoutSeconds"`
	Version        uint              `json:"version"`
}

type Action struct {
	ID           string   `json:"id"`
	ConnectionID string   `json:"connectionId"`
	Name         string   `json:"name"`
	Kind         string   `json:"kind"`
	Scope        string   `json:"scope"`
	Editable     bool     `json:"editable"`
	Inputs       []string `json:"inputs"`
	*ActionDetails
}

type ActionDetails struct {
	Request        Request           `json:"request"`
	Output         map[string]string `json:"output"`
	TimeoutSeconds int               `json:"timeoutSeconds"`
	Version        uint              `json:"version"`
	UpdatedAt      time.Time         `json:"updatedAt"`
}

type RunResult struct {
	RunID      string `json:"runId"`
	Output     any    `json:"output"`
	DurationMs int64  `json:"durationMs"`
}

type Service struct {
	repo    repositories.IntegrationRepository
	keys    *Keyring
	client  *http.Client
	limiter *limiter
	tokens  *tokens

	mu       sync.Mutex
	stopping bool
	running  sync.WaitGroup
}

// NewService returns a service that answers ErrUnavailable to everything when keys is nil.
func NewService(repo repositories.IntegrationRepository, keys *Keyring) *Service {
	return &Service{repo: repo, keys: keys, client: newClient(publicTransport()), limiter: newLimiter(), tokens: newTokens()}
}

// begin reports whether a new run may start. Each one that may ends with running.Done.
func (s *Service) begin() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopping {
		return false
	}
	s.running.Add(1)
	return true
}

// Drain refuses new runs and waits until the started ones are recorded or ctx ends.
// It reports whether all of them were recorded.
func (s *Service) Drain(ctx context.Context) bool {
	s.mu.Lock()
	s.stopping = true
	s.mu.Unlock()
	done := make(chan struct{})
	go func() {
		s.running.Wait()
		close(done)
	}()
	select {
	case <-done:
		return true
	case <-ctx.Done():
		return false
	}
}

// Available reports whether the server can store sign-in data.
func (s *Service) Available() bool { return s != nil && s.keys != nil }

func notFound(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrNotFound
	}
	return err
}

func newID(prefix string) string { return prefix + strings.ReplaceAll(uuid.NewString(), "-", "") }

func scopeOf(team bool) string {
	if team {
		return ScopeTeam
	}
	return ScopePersonal
}

func checkName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 80 || strings.ContainsFunc(name, unicode.IsControl) {
		return "", invalid("name needs 1 to 80 characters")
	}
	return name, nil
}

func checkBaseURL(raw string) (string, error) {
	return checkAddress("baseUrl", strings.TrimRight(strings.TrimSpace(raw), "/"))
}

func checkAddress(field, raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Opaque != "" || parsed.User != nil ||
		strings.ContainsAny(raw, "?#\\{}") || strings.ContainsFunc(raw, unicode.IsControl) || leavesPath(parsed.EscapedPath()) {
		return "", invalid("%s must be an https address without user info, query or fragment", field)
	}
	if netguard.IsBlockedHost(parsed.Hostname()) {
		return "", invalid("%s must be a public address", field)
	}
	// Escaping can make it longer than what was sent, and the column holds 500 characters.
	address := parsed.String()
	if len(address) > maxBaseURL {
		return "", invalid("%s can have at most %d characters, with special ones escaped", field, maxBaseURL)
	}
	return address, nil
}

func hostOf(baseURL string) string {
	parsed, err := url.Parse(baseURL)
	if err != nil {
		return ""
	}
	return strings.TrimSuffix(strings.ToLower(parsed.Host), ":443")
}

// checkAuth validates the kind of sign-in and drops the fields it does not use.
func checkAuth(auth Auth) (Auth, error) {
	switch auth.Type {
	case AuthNone, AuthBearer:
		return Auth{Type: auth.Type}, nil
	case AuthBasic:
		if auth.Username == "" || len(auth.Username) > 255 || strings.Contains(auth.Username, ":") ||
			strings.ContainsFunc(auth.Username, unicode.IsControl) {
			return Auth{}, invalid("auth.username is missing or not valid")
		}
		return Auth{Type: AuthBasic, Username: auth.Username}, nil
	case AuthAPIKey:
		name := strings.TrimSpace(auth.Name)
		if name == "" || len(name) > 100 || strings.ContainsFunc(name, unicode.IsControl) {
			return Auth{}, invalid("auth.name is missing or not valid")
		}
		switch auth.In {
		case InQuery:
		case InHeader:
			if !validHeader(name, "") || transportHeaders[http.CanonicalHeaderKey(name)] {
				return Auth{}, invalid("auth.name is not a valid header name")
			}
		default:
			return Auth{}, invalid("auth.in must be header or query")
		}
		return Auth{Type: AuthAPIKey, In: auth.In, Name: name}, nil
	case AuthOAuth2:
		return checkOAuth2(auth)
	default:
		return Auth{}, invalid("auth.type must be none, api_key, bearer, basic or oauth2")
	}
}

var (
	authScheme = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9._-]{0,39}$`)
	paramName  = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
)

func checkOAuth2(auth Auth) (Auth, error) {
	tokenURL, err := checkAddress("auth.tokenUrl", strings.TrimSpace(auth.TokenURL))
	if err != nil {
		return Auth{}, err
	}
	clientID, scope, scheme := strings.TrimSpace(auth.ClientID), strings.TrimSpace(auth.Scope), strings.TrimSpace(auth.Scheme)
	if clientID == "" || len(clientID) > 255 || strings.ContainsFunc(clientID, unicode.IsControl) {
		return Auth{}, invalid("auth.clientId is missing or not valid")
	}
	if len(scope) > 1000 || strings.ContainsFunc(scope, unicode.IsControl) {
		return Auth{}, invalid("auth.scope is not valid")
	}
	if scheme == "" {
		scheme = "Bearer"
	}
	if !authScheme.MatchString(scheme) {
		return Auth{}, invalid("auth.scheme is not valid")
	}
	if len(auth.Params) > 10 {
		return Auth{}, invalid("auth.params can have at most 10 fields")
	}
	var params map[string]string
	for name, value := range auth.Params {
		switch strings.ToLower(name) {
		case "grant_type", "client_id", "client_secret", "scope":
			return Auth{}, invalid("auth.params cannot set %s", strings.ToLower(name))
		}
		if !paramName.MatchString(name) || value == "" || len(value) > 500 || strings.ContainsFunc(value, unicode.IsControl) {
			return Auth{}, invalid("auth.params has a name or value that is not valid")
		}
		if params == nil {
			params = map[string]string{}
		}
		params[name] = value
	}
	return Auth{Type: AuthOAuth2, TokenURL: tokenURL, ClientID: clientID, Scope: scope, Scheme: scheme, Params: params}, nil
}

func checkSecret(auth Auth, secret *Secret) error {
	if auth.Type == AuthNone {
		if secret != nil {
			return invalid("secret is not used with auth.type none")
		}
		return nil
	}
	if secret == nil {
		return invalid("secret is required")
	}
	if secret.Value == "" || len(secret.Value) > 4096 || strings.TrimSpace(secret.Value) != secret.Value ||
		strings.ContainsFunc(secret.Value, unicode.IsControl) {
		return invalid("secret.value must have 1 to 4096 characters without line breaks or spaces around it")
	}
	return nil
}

func authOf(c *models.IntegrationConnection) Auth {
	if c.AuthType != AuthOAuth2 {
		return Auth{Type: c.AuthType, In: c.AuthIn, Name: c.AuthName, Username: c.AuthUsername}
	}
	auth := Auth{Type: c.AuthType, ClientID: c.AuthUsername}
	var settings oauth2Settings
	// Damaged settings leave the address empty: the connection is shown and can be repaired.
	if c.AuthSettings != nil && json.Unmarshal([]byte(*c.AuthSettings), &settings) == nil {
		auth.TokenURL, auth.Scope, auth.Scheme, auth.Params = settings.TokenURL, settings.Scope, settings.Scheme, settings.Params
	}
	return auth
}

func (s *Service) connectionView(caller Caller, c *models.IntegrationConnection) Connection {
	view := Connection{ID: c.ID, Name: c.Name, Scope: scopeOf(c.Team()), Editable: caller.mayEdit(c.Team())}
	if view.Editable {
		_, err := s.secretOf(c)
		view.ConnectionDetails = &ConnectionDetails{BaseURL: c.BaseURL, Auth: authOf(c),
			HasSecret: c.Secret != nil && err == nil, Version: c.Version, UpdatedAt: c.UpdatedAt}
	}
	return view
}

func (s *Service) secretOf(c *models.IntegrationConnection) (string, error) {
	if c.Secret == nil {
		if c.AuthType == AuthNone {
			return "", nil
		}
		return "", errUnreadable
	}
	return s.keys.decrypt(c.TenantID, c.ID, *c.Secret)
}

func (s *Service) Connections(ctx context.Context, caller Caller) ([]Connection, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	rows, err := s.repo.ListConnections(ctx, caller.TenantID, caller.UserID)
	if err != nil {
		return nil, err
	}
	views := make([]Connection, len(rows))
	for i := range rows {
		views[i] = s.connectionView(caller, &rows[i])
	}
	return views, nil
}

// describe fills a row from an input. The secret is handled by the caller.
func describe(row *models.IntegrationConnection, input ConnectionInput) error {
	name, err := checkName(input.Name)
	if err != nil {
		return err
	}
	baseURL, err := checkBaseURL(input.BaseURL)
	if err != nil {
		return err
	}
	auth, err := checkAuth(input.Auth)
	if err != nil {
		return err
	}
	row.Name, row.BaseURL = name, baseURL
	row.AuthType, row.AuthIn, row.AuthName, row.AuthUsername = auth.Type, auth.In, auth.Name, auth.Username
	row.AuthSettings = nil
	if auth.Type == AuthOAuth2 {
		settings, err := json.Marshal(oauth2Settings{TokenURL: auth.TokenURL, Scope: auth.Scope, Scheme: auth.Scheme, Params: auth.Params})
		if err != nil {
			return err
		}
		text := string(settings)
		row.AuthUsername, row.AuthSettings = auth.ClientID, &text
	}
	return nil
}

func (s *Service) setSecret(row *models.IntegrationConnection, secret *Secret) error {
	if err := checkSecret(authOf(row), secret); err != nil {
		return err
	}
	row.Secret = nil
	if secret == nil {
		return nil
	}
	sealed, err := s.keys.encrypt(row.TenantID, row.ID, secret.Value)
	if err != nil {
		return err
	}
	row.Secret = &sealed
	return nil
}

func (s *Service) CreateConnection(ctx context.Context, caller Caller, input ConnectionInput) (*Connection, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	if input.Scope != ScopePersonal && input.Scope != ScopeTeam {
		return nil, invalid("scope must be personal or team")
	}
	if !caller.mayEdit(input.Scope == ScopeTeam) {
		return nil, ErrForbidden
	}
	row := &models.IntegrationConnection{ID: newID("con_"), TenantID: caller.TenantID, Version: 1}
	if input.Scope == ScopePersonal {
		row.UserID = &caller.UserID
	}
	if err := describe(row, input); err != nil {
		return nil, err
	}
	if err := s.setSecret(row, input.Secret); err != nil {
		return nil, err
	}
	if err := s.repo.CreateConnection(ctx, row, maxConnections); err != nil {
		return nil, err
	}
	view := s.connectionView(caller, row)
	return &view, nil
}

// editableConnection finds a connection that the caller may change.
func (s *Service) editableConnection(ctx context.Context, caller Caller, id string) (*models.IntegrationConnection, error) {
	row, err := s.repo.FindConnection(ctx, caller.TenantID, caller.UserID, id)
	if err != nil {
		return nil, notFound(err)
	}
	if !caller.mayEdit(row.Team()) {
		return nil, ErrForbidden
	}
	return row, nil
}

func (s *Service) UpdateConnection(ctx context.Context, caller Caller, id string, input ConnectionInput) (*Connection, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	row, err := s.editableConnection(ctx, caller, id)
	if err != nil {
		return nil, err
	}
	if input.Version == 0 {
		return nil, invalid("version is required")
	}
	if input.Version != row.Version {
		return nil, ErrChanged
	}
	if input.Scope != "" && input.Scope != scopeOf(row.Team()) {
		return nil, invalid("scope cannot be changed")
	}
	before := *row
	if err := describe(row, input); err != nil {
		return nil, err
	}
	// The stored value stays only where it was meant for: another host or sign-in needs it again.
	keeps := input.Secret == nil && reflect.DeepEqual(authOf(row), authOf(&before)) && hostOf(row.BaseURL) == hostOf(before.BaseURL)
	if !keeps {
		if err := s.setSecret(row, input.Secret); err != nil {
			return nil, err
		}
	}
	row.Version++
	saved, err := s.repo.UpdateConnection(ctx, row, input.Version)
	if err != nil {
		return nil, err
	}
	if !saved {
		return nil, ErrChanged
	}
	view := s.connectionView(caller, row)
	return &view, nil
}

func (s *Service) DeleteConnection(ctx context.Context, caller Caller, id string) error {
	if !s.Available() {
		return ErrUnavailable
	}
	row, err := s.editableConnection(ctx, caller, id)
	if err != nil {
		return err
	}
	return s.repo.DeleteConnection(ctx, row.TenantID, row.ID)
}

// check validates an action, fills in defaults and returns the placeholders it uses.
func (a *ActionInput) check() ([]string, error) {
	name, err := checkName(a.Name)
	if err != nil {
		return nil, err
	}
	a.Name = name
	if a.Kind != KindRead && a.Kind != KindWrite {
		return nil, invalid("kind must be read or write")
	}
	if a.TimeoutSeconds == 0 {
		a.TimeoutSeconds = defaultTimeout
	}
	if a.TimeoutSeconds < minTimeout || a.TimeoutSeconds > MaxTimeout {
		return nil, invalid("timeoutSeconds must be from %d to %d", minTimeout, MaxTimeout)
	}
	if err := checkOutput(a.Output); err != nil {
		return nil, err
	}
	inputs, err := a.Request.check(a.Kind)
	if err != nil {
		return nil, err
	}
	if inputs == nil {
		inputs = []string{}
	}
	return inputs, nil
}

func (a *ActionInput) saveTo(row *models.IntegrationAction) error {
	request, err := json.Marshal(a.Request)
	if err != nil {
		return err
	}
	if a.Output == nil {
		a.Output = map[string]string{}
	}
	output, err := json.Marshal(a.Output)
	if err != nil {
		return err
	}
	if len(request) > maxRequestJSON {
		return invalid("the request is too large")
	}
	row.Name, row.Kind, row.TimeoutSeconds = a.Name, a.Kind, a.TimeoutSeconds
	row.Request, row.Output = string(request), string(output)
	return nil
}

func storedAction(row *models.IntegrationAction) (*ActionInput, []string, error) {
	action := &ActionInput{ConnectionID: row.ConnectionID, Name: row.Name, Kind: row.Kind, TimeoutSeconds: row.TimeoutSeconds}
	if err := decodeJSON([]byte(row.Request), &action.Request); err != nil {
		return nil, nil, err
	}
	if err := decodeJSON([]byte(row.Output), &action.Output); err != nil {
		return nil, nil, err
	}
	inputs, err := action.check()
	return action, inputs, err
}

func actionView(caller Caller, row *models.IntegrationAction, team bool) (Action, error) {
	action, inputs, err := storedAction(row)
	if err != nil {
		return Action{}, fmt.Errorf("stored action %s cannot be read", row.ID)
	}
	view := Action{ID: row.ID, ConnectionID: row.ConnectionID, Name: row.Name, Kind: row.Kind,
		Scope: scopeOf(team), Editable: caller.mayEdit(team), Inputs: inputs}
	if view.Editable {
		view.ActionDetails = &ActionDetails{Request: action.Request, Output: action.Output,
			TimeoutSeconds: row.TimeoutSeconds, Version: row.Version, UpdatedAt: row.UpdatedAt}
	}
	return view, nil
}

func (s *Service) Actions(ctx context.Context, caller Caller) ([]Action, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	rows, err := s.repo.ListActions(ctx, caller.TenantID, caller.UserID)
	if err != nil {
		return nil, err
	}
	views := make([]Action, 0, len(rows))
	for i := range rows {
		if rows[i].Connection == nil { // deleted between the two reads
			continue
		}
		view, err := actionView(caller, &rows[i], rows[i].Connection.Team())
		if err != nil {
			// One damaged row must not hide the others.
			logger.Error("Integration: action left out of the list", map[string]interface{}{"error": err.Error()})
			continue
		}
		views = append(views, view)
	}
	return views, nil
}

// actionConnection finds the connection that an action names.
func (s *Service) actionConnection(ctx context.Context, caller Caller, id string) (*models.IntegrationConnection, error) {
	if id == "" {
		return nil, invalid("connectionId is required")
	}
	return s.editableConnection(ctx, caller, id)
}

func (s *Service) CreateAction(ctx context.Context, caller Caller, input ActionInput) (*Action, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	connection, err := s.actionConnection(ctx, caller, input.ConnectionID)
	if err != nil {
		return nil, err
	}
	if _, err := input.check(); err != nil {
		return nil, err
	}
	row := &models.IntegrationAction{ID: newID("act_"), TenantID: caller.TenantID, ConnectionID: connection.ID, Version: 1}
	if err := input.saveTo(row); err != nil {
		return nil, err
	}
	if err := s.repo.CreateAction(ctx, row, maxActions); err != nil {
		return nil, notFound(err)
	}
	view, err := actionView(caller, row, connection.Team())
	return &view, err
}

func (s *Service) editableAction(ctx context.Context, caller Caller, id string) (*models.IntegrationAction, error) {
	row, err := s.repo.FindAction(ctx, caller.TenantID, caller.UserID, id)
	if err != nil {
		return nil, notFound(err)
	}
	if !caller.mayEdit(row.Connection.Team()) {
		return nil, ErrForbidden
	}
	return row, nil
}

func (s *Service) UpdateAction(ctx context.Context, caller Caller, id string, input ActionInput) (*Action, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	row, err := s.editableAction(ctx, caller, id)
	if err != nil {
		return nil, err
	}
	if input.Version == 0 {
		return nil, invalid("version is required")
	}
	if input.Version != row.Version {
		return nil, ErrChanged
	}
	team := row.Connection.Team()
	if input.ConnectionID != row.ConnectionID {
		connection, err := s.actionConnection(ctx, caller, input.ConnectionID)
		if err != nil {
			return nil, err
		}
		if connection.Team() != team {
			return nil, invalid("scope cannot be changed")
		}
		row.ConnectionID = connection.ID
	}
	row.Connection = nil
	if _, err := input.check(); err != nil {
		return nil, err
	}
	if err := input.saveTo(row); err != nil {
		return nil, err
	}
	row.Version++
	saved, err := s.repo.UpdateAction(ctx, row, input.Version)
	if err != nil {
		return nil, notFound(err)
	}
	if !saved {
		return nil, ErrChanged
	}
	view, err := actionView(caller, row, team)
	return &view, err
}

func (s *Service) DeleteAction(ctx context.Context, caller Caller, id string) error {
	if !s.Available() {
		return ErrUnavailable
	}
	row, err := s.editableAction(ctx, caller, id)
	if err != nil {
		return err
	}
	return s.repo.DeleteAction(ctx, row.TenantID, row.ID)
}

// Run runs a saved action. started is called with the longest time it can take once it is allowed.
func (s *Service) Run(ctx context.Context, caller Caller, id string, input map[string]any, started func(time.Duration)) (*RunResult, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	row, err := s.repo.FindAction(ctx, caller.TenantID, caller.UserID, id)
	if err != nil {
		return nil, notFound(err)
	}
	action, inputs, err := storedAction(row)
	if err != nil {
		return nil, fmt.Errorf("stored action %s cannot be read", row.ID)
	}
	return s.run(ctx, caller, row.Connection, action, inputs, input, &row.ID, started)
}

// Test runs an action that is not saved.
func (s *Service) Test(ctx context.Context, caller Caller, action ActionInput, input map[string]any, started func(time.Duration)) (*RunResult, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	connection, err := s.actionConnection(ctx, caller, action.ConnectionID)
	if err != nil {
		return nil, err
	}
	if action.Name == "" {
		action.Name = "test" // a name is only needed to save it
	}
	inputs, err := action.check()
	if err != nil {
		return nil, err
	}
	return s.run(ctx, caller, connection, &action, inputs, input, nil, started)
}

func (s *Service) run(ctx context.Context, caller Caller, connection *models.IntegrationConnection, action *ActionInput,
	inputs []string, sent map[string]any, actionID *string, started func(time.Duration)) (*RunResult, error) {
	values, err := readInput(sent, inputs)
	if err != nil {
		return nil, err
	}
	out, err := action.Request.build(connection.BaseURL, values)
	if err != nil {
		return nil, err
	}
	if !s.begin() {
		return nil, ErrStopping
	}
	defer s.running.Done()
	wait, done := s.limiter.take(time.Now(), fmt.Sprintf("workspace:%d", caller.TenantID),
		fmt.Sprintf("user:%d", caller.UserID), "connection:"+connection.ID)
	if wait > 0 {
		return nil, &RateError{Wait: wait}
	}
	defer done()

	timeout := time.Duration(action.TimeoutSeconds) * time.Second
	if started != nil {
		started(timeout)
	}
	// A client that disconnects does not stop the request, so its result is always recorded.
	ctx = context.WithoutCancel(ctx)
	run := &models.IntegrationRun{ID: newID("run_"), TenantID: caller.TenantID, UserID: caller.UserID,
		ActionID: actionID, Team: connection.Team(), Test: actionID == nil, StartedAt: time.Now(), Result: resultUnknown}
	s.record(ctx, run, s.repo.CreateRun)
	began := time.Now()

	var res result
	var output any
	if secret, err := s.secretOf(connection); err != nil {
		// The key it was stored with is gone, so it has to be entered again.
		logger.Warn("Integration: stored sign-in data cannot be read", map[string]interface{}{"connectionId": connection.ID})
		res = result{failure: FailNoSecret}
	} else {
		limited, cancel := context.WithTimeout(ctx, timeout)
		res = s.send(limited, connection, out, secret)
		cancel()
		if res.failure == "" {
			if output, err = readOutput(res.body, res.contentType, action.Output); err != nil {
				res.failure = FailAnswer
			}
		}
	}

	run.DurationMs = time.Since(began).Milliseconds()
	run.Result = res.failure
	if res.failure == "" {
		run.Result = "ok"
	}
	if res.status != 0 {
		run.UpstreamStatus = &res.status
	}
	s.record(ctx, run, s.repo.SaveRun)
	if res.failure != "" {
		return nil, &RunError{RunID: run.ID, Type: res.failure, UpstreamStatus: run.UpstreamStatus,
			Retryable: retryable(res.failure, action.Request.Method)}
	}
	return &RunResult{RunID: run.ID, Output: output, DurationMs: run.DurationMs}, nil
}

// record writes the run. A failure is only logged: what the external system does counts more than the record.
func (s *Service) record(ctx context.Context, run *models.IntegrationRun, write func(context.Context, *models.IntegrationRun) error) {
	ctx, cancel := context.WithTimeout(ctx, recordTimeout)
	defer cancel()
	if err := write(ctx, run); err != nil {
		logger.Error("Integration: run could not be recorded", map[string]interface{}{"runId": run.ID, "error": logger.SafeErrorText(err)})
	}
}

// send signs in and sends the request. With oauth2 it gets the access token first.
func (s *Service) send(ctx context.Context, connection *models.IntegrationConnection, out *outgoing, secret string) result {
	auth := authOf(connection)
	if auth.Type != AuthOAuth2 {
		return call(ctx, s.client, out, credentials{authType: auth.Type, in: auth.In, name: auth.Name, username: auth.Username, secret: secret})
	}
	id, version := connection.ID, connection.Version
	token, res := s.tokens.get(ctx, s.client, id, version, auth, secret, "")
	if res.failure != "" {
		return res
	}
	res = call(ctx, s.client, out, credentials{authType: AuthOAuth2, scheme: auth.Scheme, secret: token})
	if res.status != http.StatusUnauthorized {
		return res
	}
	// The external system ended the token early. Only a GET is sent again, a write fails and the next
	// run gets a new token.
	if out.method != http.MethodGet {
		s.tokens.drop(ctx, id, version, token)
		return res
	}
	fresh, failed := s.tokens.get(ctx, s.client, id, version, auth, secret, token)
	if failed.failure != "" {
		return failed
	}
	// The request may have been sent twice already, so this is the last time.
	res, _ = send(ctx, s.client, out, credentials{authType: AuthOAuth2, scheme: auth.Scheme, secret: fresh})
	if res.status == http.StatusUnauthorized {
		s.tokens.drop(ctx, id, version, fresh)
	}
	return res
}

// retryable reports whether another try can help without the risk of writing twice. A POST can write
// even if it is marked as a read, so only a GET counts as safe.
func retryable(failure, method string) bool {
	switch failure {
	case FailRateLimited:
		return true
	case FailUpstream, FailUnreachable, FailTimeout:
		return method == http.MethodGet
	default:
		return false
	}
}

// Runs lists runs, newest first: the caller's own and, for the owner, all runs of team actions.
func (s *Service) Runs(ctx context.Context, caller Caller, actionID, before string, limit int) ([]models.IntegrationRun, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	if limit <= 0 || limit > maxRunsPage {
		limit = maxRunsPage
	}
	runs, err := s.repo.ListRuns(ctx, repositories.IntegrationRunQuery{TenantID: caller.TenantID, UserID: caller.UserID,
		TeamRuns: caller.Owner, ActionID: actionID, Before: before, Limit: limit})
	return runs, notFound(err)
}

// PurgeRuns deletes old runs and ended access tokens now and then every hour until ctx ends.
func (s *Service) PurgeRuns(ctx context.Context) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		s.tokens.purge(time.Now())
		if err := s.repo.DeleteRunsBefore(ctx, time.Now().Add(-runRetention)); err != nil && ctx.Err() == nil {
			logger.Warn("Integration: old runs could not be deleted", map[string]interface{}{"error": logger.SafeErrorText(err)})
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
