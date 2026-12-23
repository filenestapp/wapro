package extension

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/zoho"
)

const (
	zohoCallTimeout     = 45 * time.Second
	zohoChatDeals       = 5
	zohoChatContactsMax = 5
)

// zohoRegion is one Zoho data center. A token works only in the region that issued it.
type zohoRegion struct{ api, crm string }

var zohoRegions = map[string]zohoRegion{
	"us": {"https://www.zohoapis.com", "https://crm.zoho.com"},
	"eu": {"https://www.zohoapis.eu", "https://crm.zoho.eu"},
	"in": {"https://www.zohoapis.in", "https://crm.zoho.in"},
	"au": {"https://www.zohoapis.com.au", "https://crm.zoho.com.au"},
	"jp": {"https://www.zohoapis.jp", "https://crm.zoho.jp"},
	"cn": {"https://www.zohoapis.com.cn", "https://crm.zoho.com.cn"},
	"ca": {"https://www.zohoapis.ca", "https://crm.zohocloud.ca"},
}

// zohoRegionOf reads the optional dc query parameter of the plugin address. The default is the US.
func zohoRegionOf(c *gin.Context) (zohoRegion, bool) {
	dc := strings.ToLower(strings.TrimSpace(c.Query("dc")))
	if dc == "" {
		dc = "us"
	}
	region, ok := zohoRegions[dc]
	return region, ok
}

var phoneDigits = regexp.MustCompile(`^[0-9]{6,20}$`)

// zohoPhone returns the digits of a private chat's phone number. Groups have none, and a chat with a
// hidden number (@lid) has one only when the panel knows it.
func zohoPhone(chatID, phone string) string {
	if user, server, ok := strings.Cut(chatID, "@"); ok && (server == "c.us" || server == "s.whatsapp.net") {
		phone = user
	} else if server == "g.us" {
		return ""
	}
	digits := strings.NewReplacer("+", "", " ", "", "-", "", "(", "", ")", "").Replace(strings.TrimSpace(phone))
	if !phoneDigits.MatchString(digits) {
		return ""
	}
	return digits
}

// ChatCard answers the plugin call made when a chat opens: the Zoho contact with the chat's phone
// number and its deals, in the {name, data, link, sync} shape a plugin shows. States the user can act
// on are answered as text, because a failed plugin call is shown without a reason.
func (h *ZohoHandler) ChatCard(c *gin.Context) {
	if h.mustUser(c) == nil {
		return
	}
	region, ok := zohoRegionOf(c)
	if !ok {
		response.BadRequestError(c, h.t(c, "error.zoho.region"))
		return
	}
	card := func(data interface{}, link string, sync bool) {
		response.Success(c, gin.H{"name": "Zoho CRM", "data": data, "link": link, "sync": sync})
	}
	phone := zohoPhone(c.Query("contactId"), c.Query("phone"))
	if phone == "" {
		card(h.t(c, "zoho.noPhone"), "", false)
		return
	}
	client := h.getClient(c)
	if client == nil {
		card(h.t(c, "zoho.noToken"), "", false)
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), zohoCallTimeout)
	defer cancel()
	list := region.crm + "/crm/tab/Contacts"
	contacts, err := zoho.NewContactService(client).SearchByPhone(ctx, phone)
	if err != nil {
		h.zohoFailure(c, err, func(text string) { card(text, "", false) })
		return
	}
	switch {
	case len(contacts) == 0:
		card(h.t(c, "zoho.noMatch"), list, true)
		return
	case len(contacts) > 1:
		card(h.severalMatches(c, contacts), list, false)
		return
	}

	contact := contacts[0]
	deals, _, err := zoho.NewDealService(client).ListForContact(ctx, contact.ID, 1, zohoChatDeals)
	if err != nil {
		h.zohoFailure(c, err, func(text string) { card(text, "", false) })
		return
	}
	data := cardFields{{h.t(c, "zoho.contact"), zohoContactName(contact)}}
	if contact.Email != "" {
		data = append(data, cardField{h.t(c, "zoho.email"), contact.Email})
	}
	rows := make([]string, 0, len(deals))
	for _, deal := range deals {
		parts := []string{deal.DealName}
		if deal.Stage != "" {
			parts = append(parts, deal.Stage)
		}
		if deal.Amount > 0 {
			parts = append(parts, fmt.Sprintf("%.2f", deal.Amount))
		}
		rows = append(rows, strings.Join(parts, " · "))
	}
	if len(rows) > 0 {
		data = append(data, cardField{h.t(c, "zoho.deals"), rows})
	}
	card(data, list+"/"+contact.ID, true)
}

// cardFields is a JSON object that keeps its order, because a plugin shows the fields as they come.
type cardFields []cardField

type cardField struct {
	label string
	value interface{}
}

func (f cardFields) MarshalJSON() ([]byte, error) {
	var out bytes.Buffer
	out.WriteByte('{')
	for i, field := range f {
		if i > 0 {
			out.WriteByte(',')
		}
		label, err := json.Marshal(field.label)
		if err != nil {
			return nil, err
		}
		value, err := json.Marshal(field.value)
		if err != nil {
			return nil, err
		}
		out.Write(label)
		out.WriteByte(':')
		out.Write(value)
	}
	out.WriteByte('}')
	return out.Bytes(), nil
}

// severalMatches names the first contacts that share the chat's number.
func (h *ZohoHandler) severalMatches(c *gin.Context, contacts []zoho.Contact) string {
	lines := []string{h.t(c, "zoho.severalMatches")}
	for i, contact := range contacts {
		if i == zohoChatContactsMax {
			lines = append(lines, "…")
			break
		}
		lines = append(lines, zohoContactName(contact))
	}
	return strings.Join(lines, "\n")
}

func zohoContactName(contact zoho.Contact) string {
	return strings.TrimSpace(contact.FirstName + " " + contact.LastName)
}

// zohoChatSync is the body the plugin's Sync button sends.
type zohoChatSync struct {
	ID          string `json:"id"`
	ContactInfo struct {
		Name          string `json:"name"`
		FormattedName string `json:"formattedName"`
		Pushname      string `json:"pushname"`
		Phone         string `json:"phone"`
	} `json:"contactInfo"`
	CustomData struct {
		Email string `json:"email"`
	} `json:"customData"`
}

// syncChatContact creates the chat's contact in Zoho, or completes the one with the same number.
// The name kept in Zoho is never replaced by the WhatsApp name.
func (h *ZohoHandler) syncChatContact(c *gin.Context, client *zoho.Client, chat zohoChatSync) {
	phone := zohoPhone(chat.ID, chat.ContactInfo.Phone)
	if phone == "" {
		response.BadRequestError(c, h.t(c, "zoho.noPhone"))
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), zohoCallTimeout)
	defer cancel()
	fail := func(err error) {
		h.zohoFailure(c, err, func(text string) {
			response.Error(c, http.StatusBadGateway, http.StatusBadGateway, text)
		})
	}
	service := zoho.NewContactService(client)
	matches, err := service.SearchByPhone(ctx, phone)
	if err != nil {
		fail(err)
		return
	}
	if len(matches) > 1 {
		response.Error(c, http.StatusConflict, http.StatusConflict, h.severalMatches(c, matches))
		return
	}
	email := strings.TrimSpace(chat.CustomData.Email)
	if len(matches) == 1 {
		action := "unchanged"
		if email != "" && matches[0].Email == "" {
			if err := service.UpdateFromChat(ctx, matches[0].ID, &zoho.Contact{Email: email}); err != nil {
				fail(err)
				return
			}
			action = "update"
		}
		response.Success(c, gin.H{"success": true, "action": action, "id": matches[0].ID})
		return
	}
	name := "+" + phone
	for _, candidate := range []string{chat.ContactInfo.Name, chat.ContactInfo.FormattedName, chat.ContactInfo.Pushname} {
		if candidate = strings.TrimSpace(candidate); candidate != "" {
			name = candidate
			break
		}
	}
	// Zoho requires a last name; WhatsApp has a single name field.
	id, err := service.CreateFromChat(ctx, &zoho.Contact{LastName: name, Phone: "+" + phone, Email: email})
	if err != nil {
		fail(err)
		return
	}
	response.Success(c, gin.H{"success": true, "action": "insert", "id": id})
}

// zohoFailure turns a refused token into a text for the user. It must not become a 401, which would
// sign the user out of WAPro. Everything else is logged and answered as an internal error.
func (h *ZohoHandler) zohoFailure(c *gin.Context, err error, tell func(string)) {
	var apiErr *zoho.APIError
	if errors.As(err, &apiErr) && (apiErr.StatusCode == http.StatusUnauthorized || apiErr.StatusCode == http.StatusForbidden) {
		tell(h.t(c, "zoho.tokenRejected"))
		return
	}
	response.InternalServerError(c, h.t(c, "error.zoho.failed"), err)
}
