package zoho

import (
	"context"
	"encoding/json"
	"fmt"
)

// ContactService handles contact-related operations
type ContactService struct {
	client *Client
}

// NewContactService creates a new ContactService
func NewContactService(client *Client) *ContactService {
	return &ContactService{client: client}
}

// Contact represents a Zoho CRM Contact
type Contact struct {
	ID         string                 `json:"id,omitempty"`
	FirstName  string                 `json:"First_Name,omitempty"`
	LastName   string                 `json:"Last_Name,omitempty"`
	Email      string                 `json:"Email,omitempty"`
	Phone      string                 `json:"Phone,omitempty"`
	Mobile     string                 `json:"Mobile,omitempty"`
	Title      string                 `json:"Title,omitempty"`
	Department string                 `json:"Department,omitempty"`
	Account    *AccountReference      `json:"Account,omitempty"`
	Owner      *UserReference         `json:"Owner,omitempty"`
	CreatedBy  *UserReference         `json:"Created_By,omitempty"`
	ModifiedBy *UserReference         `json:"Modified_By,omitempty"`
	CreatedTime string                `json:"Created_Time,omitempty"`
	ModifiedTime string               `json:"Modified_Time,omitempty"`
	// Custom fields can be added as needed
	CustomFields map[string]interface{} `json:"-"`
}

// AccountReference represents a reference to an Account
type AccountReference struct {
	ID   string `json:"id,omitempty"`
	Name string `json:"name,omitempty"`
}

// UserReference represents a reference to a User
type UserReference struct {
	ID   string `json:"id,omitempty"`
	Name string `json:"name,omitempty"`
}

// MarshalJSON handles custom field serialization
func (c *Contact) MarshalJSON() ([]byte, error) {
	type Alias Contact
	aux := &struct {
		*Alias
	}{
		Alias: (*Alias)(c),
	}

	// Add custom fields to the main struct
	if c.CustomFields != nil {
		// Create a map and serialize manually
		result := make(map[string]interface{})

		// Add standard fields
		data, _ := json.Marshal(aux)
		json.Unmarshal(data, &result)

		// Add custom fields
		for key, value := range c.CustomFields {
			result[key] = value
		}

		return json.Marshal(result)
	}

	return json.Marshal(aux)
}

// UpsertRequest represents the request for upsert operation
type UpsertRequest struct {
	Data []map[string]interface{} `json:"data"`
}

// UpsertResult represents the result of upsert operation
type UpsertResult struct {
	Action string `json:"action"`
	ID     string `json:"id"`
}

// Upsert creates or updates a contact in Zoho CRM
func (s *ContactService) Upsert(ctx context.Context, contact *Contact) (*UpsertResult, error) {
	url := s.client.buildURL("/Contacts/upsert")

	// Prepare the request payload
	contactData := s.prepareContactData(contact)

	payload := UpsertRequest{
		Data: []map[string]interface{}{contactData},
	}

	resp, err := s.client.doRequest(ctx, "POST", url, payload)
	if err != nil {
		return nil, fmt.Errorf("failed to upsert contact: %w", err)
	}

	var result struct {
		Data []struct {
			Action string `json:"action"`
			ID     string `json:"id"`
		} `json:"data"`
	}

	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	if len(result.Data) == 0 {
		return nil, fmt.Errorf("no data returned from Zoho API")
	}

	s.client.logger.Info("Contact upserted successfully", map[string]interface{}{
		"action": result.Data[0].Action,
		"id":     result.Data[0].ID,
	})

	return &UpsertResult{
		Action: result.Data[0].Action,
		ID:     result.Data[0].ID,
	}, nil
}

// prepareContactData converts Contact to Zoho API format
func (s *ContactService) prepareContactData(contact *Contact) map[string]interface{} {
	data := make(map[string]interface{})

	// Standard fields
	if contact.FirstName != "" {
		data["First_Name"] = contact.FirstName
	}
	if contact.LastName != "" {
		data["Last_Name"] = contact.LastName
	}
	if contact.Email != "" {
		data["Email"] = contact.Email
	}
	if contact.Phone != "" {
		data["Phone"] = contact.Phone
	}
	if contact.Mobile != "" {
		data["Mobile"] = contact.Mobile
	}
	if contact.Title != "" {
		data["Title"] = contact.Title
	}
	if contact.Department != "" {
		data["Department"] = contact.Department
	}

	// Account reference
	if contact.Account != nil {
		data["Account"] = map[string]string{
			"id":   contact.Account.ID,
			"name": contact.Account.Name,
		}
	}

	// Owner reference
	if contact.Owner != nil {
		data["Owner"] = map[string]string{
			"id":   contact.Owner.ID,
			"name": contact.Owner.Name,
		}
	}

	// Custom fields
	if contact.CustomFields != nil {
		for key, value := range contact.CustomFields {
			data[key] = value
		}
	}

	return data
}

// GetByID retrieves a contact by ID
func (s *ContactService) GetByID(ctx context.Context, contactID string) (*Contact, error) {
	url := s.client.buildURL(fmt.Sprintf("/Contacts/%s", contactID))

	resp, err := s.client.doRequest(ctx, "GET", url, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to get contact: %w", err)
	}

	var result struct {
		Data []Contact `json:"data"`
	}

	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	if len(result.Data) == 0 {
		return nil, fmt.Errorf("contact not found: %s", contactID)
	}

	return &result.Data[0], nil
}

// SearchByEmail searches for contacts by email
func (s *ContactService) SearchByEmail(ctx context.Context, email string) ([]Contact, error) {
	url := s.client.buildURL("/Contacts/search")

	payload := map[string]interface{}{
		"criteria": map[string]interface{}{
			"field":    "Email",
			"operator": "equal",
			"value":    email,
		},
	}

	resp, err := s.client.doRequest(ctx, "POST", url, payload)
	if err != nil {
		return nil, fmt.Errorf("failed to search contacts: %w", err)
	}

	var result struct {
		Data []Contact `json:"data"`
	}

	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	return result.Data, nil
}

// List retrieves all contacts with pagination
func (s *ContactService) List(ctx context.Context, page, perPage int) ([]Contact, *ResponseInfo, error) {
	url := s.client.buildURL("/Contacts")

	if page > 0 && perPage > 0 {
		url = fmt.Sprintf("%s?page=%d&per_page=%d", url, page, perPage)
	}

	resp, err := s.client.doRequest(ctx, "GET", url, nil)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to list contacts: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, nil, err
	}

	contacts := make([]Contact, 0)
	for _, data := range result.Data {
		var contact Contact
		if err := json.Unmarshal(data, &contact); err != nil {
			s.client.logger.Error("Failed to parse contact", map[string]interface{}{"error": err})
			continue
		}
		contacts = append(contacts, contact)
	}

	return contacts, result.Info, nil
}

// Create creates a new contact in Zoho CRM
func (s *ContactService) Create(ctx context.Context, contact *Contact) (*Contact, error) {
	url := s.client.buildURL("/Contacts")

	contactData := s.prepareContactData(contact)

	payload := UpsertRequest{
		Data: []map[string]interface{}{contactData},
	}

	resp, err := s.client.doRequest(ctx, "POST", url, payload)
	if err != nil {
		return nil, fmt.Errorf("failed to create contact: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	if len(result.Data) == 0 {
		return nil, fmt.Errorf("no data returned from Zoho API")
	}

	var createdContact Contact
	if err := json.Unmarshal(result.Data[0], &createdContact); err != nil {
		return nil, fmt.Errorf("failed to parse created contact: %w", err)
	}

	s.client.logger.Info("Contact created successfully", map[string]interface{}{
		"id": createdContact.ID,
	})

	return &createdContact, nil
}

// Update updates an existing contact in Zoho CRM
func (s *ContactService) Update(ctx context.Context, contact *Contact) (*Contact, error) {
	if contact.ID == "" {
		return nil, fmt.Errorf("contact ID is required for update")
	}

	url := s.client.buildURL(fmt.Sprintf("/Contacts/%s", contact.ID))

	contactData := s.prepareContactData(contact)

	payload := UpsertRequest{
		Data: []map[string]interface{}{contactData},
	}

	resp, err := s.client.doRequest(ctx, "PUT", url, payload)
	if err != nil {
		return nil, fmt.Errorf("failed to update contact: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	if len(result.Data) == 0 {
		return nil, fmt.Errorf("no data returned from Zoho API")
	}

	var updatedContact Contact
	if err := json.Unmarshal(result.Data[0], &updatedContact); err != nil {
		return nil, fmt.Errorf("failed to parse updated contact: %w", err)
	}

	s.client.logger.Info("Contact updated successfully", map[string]interface{}{
		"id": updatedContact.ID,
	})

	return &updatedContact, nil
}

// Delete deletes a contact from Zoho CRM
func (s *ContactService) Delete(ctx context.Context, contactID string) error {
	url := s.client.buildURL(fmt.Sprintf("/Contacts/%s", contactID))

	resp, err := s.client.doRequest(ctx, "DELETE", url, nil)
	if err != nil {
		return fmt.Errorf("failed to delete contact: %w", err)
	}

	if err := s.client.parseResponse(resp, nil); err != nil {
		return err
	}

	s.client.logger.Info("Contact deleted successfully", map[string]interface{}{
		"id": contactID,
	})

	return nil
}
