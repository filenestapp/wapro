package zoho

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

// chatContactFields are the only contact fields read for a chat.
const chatContactFields = "First_Name,Last_Name,Email,Phone,Mobile"

const chatDealFields = "Deal_Name,Stage,Amount,Closing_Date"

// recordResult is one entry of a Zoho insert or update response. Zoho reports a refused record
// inside a 2xx answer, so the code must be checked.
type recordResult struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details struct {
		ID string `json:"id"`
	} `json:"details"`
}

// SearchByPhone finds contacts by any of their phone fields. Zoho does not document how it matches
// formatted numbers, so the international form is tried when the plain digits find nothing.
func (s *ContactService) SearchByPhone(ctx context.Context, digits string) ([]Contact, error) {
	for _, phone := range []string{digits, "+" + digits} {
		query := url.Values{"phone": {phone}, "fields": {chatContactFields}}
		resp, err := s.client.doRequest(ctx, http.MethodGet, s.client.buildURL("/Contacts/search?"+query.Encode()), nil)
		if err != nil {
			return nil, fmt.Errorf("failed to search contacts: %w", err)
		}
		var result struct {
			Data []Contact `json:"data"`
		}
		if err := s.client.parseResponse(resp, &result); err != nil {
			return nil, err
		}
		if len(result.Data) > 0 {
			return result.Data, nil
		}
	}
	return nil, nil
}

// CreateFromChat adds a contact and returns its Zoho ID.
func (s *ContactService) CreateFromChat(ctx context.Context, contact *Contact) (string, error) {
	return s.writeOne(ctx, http.MethodPost, s.client.buildURL("/Contacts"), contact)
}

// UpdateFromChat changes the given fields of an existing contact.
func (s *ContactService) UpdateFromChat(ctx context.Context, contactID string, contact *Contact) error {
	_, err := s.writeOne(ctx, http.MethodPut, s.client.buildURL("/Contacts/"+url.PathEscape(contactID)), contact)
	return err
}

func (s *ContactService) writeOne(ctx context.Context, method, target string, contact *Contact) (string, error) {
	payload := UpsertRequest{Data: []map[string]interface{}{s.prepareContactData(contact)}}
	resp, err := s.client.doRequest(ctx, method, target, payload)
	if err != nil {
		return "", fmt.Errorf("failed to save contact: %w", err)
	}
	var result struct {
		Data []recordResult `json:"data"`
	}
	if err := s.client.parseResponse(resp, &result); err != nil {
		return "", err
	}
	if len(result.Data) == 0 {
		return "", ErrEmptyResponse
	}
	if code := result.Data[0].Code; !strings.EqualFold(code, "SUCCESS") {
		return "", NewAPIError(http.StatusBadRequest, "record refused: "+code, "")
	}
	return result.Data[0].Details.ID, nil
}

// ListForContact reads the first deals related to a contact.
func (s *DealService) ListForContact(ctx context.Context, contactID string, page, perPage int) ([]Deal, *ResponseInfo, error) {
	query := url.Values{
		"fields":   {chatDealFields},
		"page":     {fmt.Sprint(page)},
		"per_page": {fmt.Sprint(perPage)},
	}
	resp, err := s.client.doRequest(ctx, http.MethodGet,
		s.client.buildURL("/Contacts/"+url.PathEscape(contactID)+"/Deals?"+query.Encode()), nil)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to get deals by contact: %w", err)
	}
	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, nil, err
	}
	deals := make([]Deal, 0, len(result.Data))
	for _, raw := range result.Data {
		var deal Deal
		if err := json.Unmarshal(raw, &deal); err != nil {
			return nil, nil, fmt.Errorf("failed to parse deal: %w", err)
		}
		deals = append(deals, deal)
	}
	return deals, result.Info, nil
}
