package extension

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

const (
	oneContact  = `{"data":[{"id":"77","First_Name":"Ann","Last_Name":"Tan"}]}`
	twoContacts = `{"data":[{"id":"77","Last_Name":"Tan"},{"id":"78","Last_Name":"Lim"}]}`
	savedOK     = `{"data":[{"code":"SUCCESS","status":"success","details":{"id":"99"}}]}`
)

// fakeZoho answers "METHOD path" with a status and a body, and records each request.
type fakeZoho struct {
	answers map[string]string
	status  int
	calls   []string
	raw     string // the last answer, as sent
}

func (f *fakeZoho) call(t *testing.T, method, target, token, body string) (int, map[string]interface{}) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		f.calls = append(f.calls, strings.TrimSpace(fmt.Sprintf("%s %s %s", r.Method, r.URL.RequestURI(), raw)))
		if r.Header.Get("Authorization") != "Zoho-oauthtoken zoho-token" {
			t.Errorf("unexpected authorization %q", r.Header.Get("Authorization"))
		}
		if f.status != 0 {
			w.WriteHeader(f.status)
			_, _ = w.Write([]byte(`{"code":"INVALID_TOKEN","message":"private detail"}`))
			return
		}
		answer := f.answers[r.Method+" "+r.URL.Path]
		if answer == "" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		_, _ = w.Write([]byte(answer))
	}))
	defer server.Close()
	us := zohoRegions["us"]
	zohoRegions["us"] = zohoRegion{api: server.URL, crm: us.crm}
	defer func() { zohoRegions["us"] = us }()

	gin.SetMode(gin.TestMode)
	texts := i18n.NewManager("en")
	for locale, data := range i18n.DefaultLocales() {
		texts.LoadLocale(locale, data)
	}
	h := NewZohoHandler(texts, nil)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(string(middleware.UserContextKey), &models.User{})
		c.Set(string(middleware.LocaleContextKey), "en")
	})
	r.GET("/zoho", h.ChatCard)
	r.POST("/zoho", h.SyncToZoho)
	r.GET("/zoho/deals", h.GetDealsByContact)
	r.GET("/zoho/deals/paginated", h.GetDealsByContactWithPagination)
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if token != "" {
		req.Header.Set("X-Zoho-Auth-Token", token)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if strings.Contains(w.Body.String(), "private detail") {
		t.Fatalf("Zoho's own text reached the caller: %s", w.Body.String())
	}
	f.raw = w.Body.String()
	var parsed map[string]interface{}
	if err := json.Unmarshal(w.Body.Bytes(), &parsed); err != nil {
		t.Fatalf("answer is not JSON: %s", w.Body.String())
	}
	return w.Code, parsed
}

func TestZohoChatCard(t *testing.T) {
	const search, deals = "GET /crm/v8/Contacts/search", "GET /crm/v8/Contacts/77/Deals"
	private := "/zoho?contactId=6581234567%40c.us"
	tests := []struct {
		name, target, token string
		zoho                fakeZoho
		want                string
		sync                bool
		calls               int
	}{
		{"match with deals", private, "zoho-token", fakeZoho{answers: map[string]string{search: oneContact, deals: `{"data":[{"id":"1","Deal_Name":"Roof","Stage":"Won","Amount":1200}]}`}}, "Roof · Won · 1200.00", true, 2},
		{"match without deals", private, "zoho-token", fakeZoho{answers: map[string]string{search: oneContact}}, "Ann Tan", true, 2},
		{"no match tries both forms", private, "zoho-token", fakeZoho{}, "No Zoho contact", true, 2},
		{"several matches", private, "zoho-token", fakeZoho{answers: map[string]string{search: twoContacts}}, "Lim", false, 1},
		{"token rejected", private, "zoho-token", fakeZoho{status: http.StatusUnauthorized}, "expires after one hour", false, 1},
		{"no token", private, "", fakeZoho{}, "saved key", false, 0},
		{"group", "/zoho?contactId=123-456%40g.us&phone=6581234567", "zoho-token", fakeZoho{}, "no phone number", false, 0},
		{"hidden number", "/zoho?contactId=987654321%40lid", "zoho-token", fakeZoho{}, "no phone number", false, 0},
		{"hidden number known to the panel", "/zoho?contactId=987654321%40lid&phone=%2B65+8123+4567", "zoho-token", fakeZoho{answers: map[string]string{search: oneContact}}, "Ann Tan", true, 2},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			code, body := tt.zoho.call(t, http.MethodGet, tt.target, tt.token, "")
			if code != http.StatusOK {
				t.Fatalf("status %d: %v", code, body)
			}
			data := body["data"].(map[string]interface{})
			if shown := fmt.Sprint(data["data"]); !strings.Contains(shown, tt.want) || data["sync"] != tt.sync {
				t.Fatalf("card = %v", data)
			}
			// The plugin draws the Sync button only next to a link.
			if tt.sync && data["link"] == "" {
				t.Fatal("a card with Sync needs a link")
			}
			if len(tt.zoho.calls) != tt.calls {
				t.Fatalf("calls = %q", tt.zoho.calls)
			}
			for _, call := range tt.zoho.calls {
				if strings.Contains(call, "search") && !strings.Contains(call, "6581234567") {
					t.Fatalf("searched for something else: %s", call)
				}
			}
		})
	}
}

func TestZohoOutageIsAFailure(t *testing.T) {
	zoho := fakeZoho{status: http.StatusInternalServerError}
	if code, body := zoho.call(t, http.MethodGet, "/zoho?contactId=6581234567%40c.us", "zoho-token", ""); code != http.StatusInternalServerError {
		t.Fatalf("status %d: %v", code, body)
	}
	for _, request := range []string{"GET /zoho", "POST /zoho", "GET /zoho/deals", "GET /zoho/deals/paginated"} {
		method, path, _ := strings.Cut(request, " ")
		code, body := zoho.call(t, method, path+"?contactId=6581234567%40c.us&dc=mars", "zoho-token", `{"contactInfo":{}}`)
		if code != http.StatusBadRequest || !strings.Contains(fmt.Sprint(body), "Unknown Zoho region") {
			t.Fatalf("unknown region: %d %v", code, body)
		}
	}
}

func TestZohoSyncFromChat(t *testing.T) {
	const search, create, update = "GET /crm/v8/Contacts/search", "POST /crm/v8/Contacts", "PUT /crm/v8/Contacts/77"
	body := `{"type":"sync","contact":{"id":"6581234567@c.us","contactInfo":{"name":"Ann"},"customData":{"email":"ann@example.com","notes":"private note"}},"user":{}}`
	tests := []struct {
		name   string
		zoho   fakeZoho
		status int
		last   string
	}{
		{"creates", fakeZoho{answers: map[string]string{create: savedOK}}, http.StatusOK, `POST /crm/v8/Contacts {"data":[{"Email":"ann@example.com","Last_Name":"Ann","Phone":"+6581234567"}]}`},
		{"completes the email only", fakeZoho{answers: map[string]string{search: oneContact, update: savedOK}}, http.StatusOK, `PUT /crm/v8/Contacts/77 {"data":[{"Email":"ann@example.com"}]}`},
		{"refuses several matches", fakeZoho{answers: map[string]string{search: twoContacts}}, http.StatusConflict, ""},
		{"record refused inside a 2xx", fakeZoho{answers: map[string]string{create: `{"data":[{"code":"MANDATORY_NOT_FOUND","status":"error","details":{}}]}`}}, http.StatusInternalServerError, ""},
		{"token rejected is not a WAPro sign-out", fakeZoho{status: http.StatusUnauthorized}, http.StatusBadGateway, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			code, answer := tt.zoho.call(t, http.MethodPost, "/zoho", "zoho-token", body)
			if code != tt.status {
				t.Fatalf("status %d: %v", code, answer)
			}
			if code == http.StatusConflict && !strings.Contains(tt.zoho.raw, "Tan\\nLim") {
				t.Fatalf("the matches are not named: %s", tt.zoho.raw)
			}
			if last := tt.zoho.calls[len(tt.zoho.calls)-1]; tt.last != "" && last != tt.last {
				t.Fatalf("last call = %s", last)
			}
		})
	}
}

func TestZohoSyncKeepsTheOldBody(t *testing.T) {
	zoho := fakeZoho{answers: map[string]string{"POST /crm/v8/Contacts/upsert": `{"data":[{"action":"insert","id":"5"}]}`}}
	if code, body := zoho.call(t, http.MethodPost, "/zoho", "zoho-token", `{"contactInfo":{"lastName":"Tan"}}`); code != http.StatusOK {
		t.Fatalf("status %d: %v", code, body)
	}
	if code, _ := zoho.call(t, http.MethodPost, "/zoho", "zoho-token", `{}`); code != http.StatusBadRequest {
		t.Fatalf("empty body: %d", code)
	}
}

func TestZohoCardKeepsFieldOrder(t *testing.T) {
	zoho := fakeZoho{answers: map[string]string{
		"GET /crm/v8/Contacts/search":   `{"data":[{"id":"77","Last_Name":"Tan","Email":"tan@example.com"}]}`,
		"GET /crm/v8/Contacts/77/Deals": `{"data":[{"id":"1","Deal_Name":"Roof"}]}`,
	}}
	zoho.call(t, http.MethodGet, "/zoho?contactId=6581234567%40c.us", "zoho-token", "")
	if want := `{"Contact":"Tan","Email":"tan@example.com","Deals":["Roof"]}`; !strings.Contains(zoho.raw, want) {
		t.Fatalf("card = %s", zoho.raw)
	}
}
