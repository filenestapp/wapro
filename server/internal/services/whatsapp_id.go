package services

import (
	"errors"
	"regexp"
	"strings"
)

// ErrInvalidWhatsAppID means that the value is neither a phone number nor a WhatsApp ID.
var ErrInvalidWhatsAppID = errors.New("Enter the WhatsApp number with its country code, for example +65 8000 1111")

var (
	whatsAppNumber     = regexp.MustCompile(`^[1-9][0-9]{6,14}$`)
	whatsAppLinkedID   = regexp.MustCompile(`^[0-9]+$`)
	whatsAppSeparators = strings.NewReplacer(" ", "", "\u00a0", "", "-", "", "(", "", ")", "", ".", "")
)

// NormalizeWhatsAppID turns a typed phone number or WhatsApp ID into the ID that the extension
// sends when it binds the account, so both name the same seat.
func NormalizeWhatsAppID(raw string) (string, error) {
	user, server, hasServer := strings.Cut(strings.TrimSpace(raw), "@")
	server = strings.ToLower(server)
	if hasServer {
		// A device suffix (6580001111:12) belongs to a linked device, not to the account.
		user, _, _ = strings.Cut(user, ":")
	}
	if server == "lid" {
		if !whatsAppLinkedID.MatchString(user) {
			return "", ErrInvalidWhatsAppID
		}
		return user + "@lid", nil
	}
	if hasServer && server != "c.us" && server != "s.whatsapp.net" {
		return "", ErrInvalidWhatsAppID
	}
	number := whatsAppSeparators.Replace(user)
	if trimmed, ok := strings.CutPrefix(number, "+"); ok {
		number = trimmed
	} else {
		number = strings.TrimPrefix(number, "00")
	}
	if !whatsAppNumber.MatchString(number) {
		return "", ErrInvalidWhatsAppID
	}
	return number + "@c.us", nil
}
