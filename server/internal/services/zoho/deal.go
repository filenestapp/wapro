package zoho

import (
	"context"
	"encoding/json"
	"fmt"
)

// DealService handles deal-related operations
type DealService struct {
	client *Client
}

// NewDealService creates a new DealService
func NewDealService(client *Client) *DealService {
	return &DealService{client: client}
}

// Deal represents a Zoho CRM Deal
type Deal struct {
	ID              string           `json:"id,omitempty"`
	DealName        string           `json:"Deal_Name,omitempty"`
	Stage           string           `json:"Stage,omitempty"`
	Amount          float64          `json:"Amount,omitempty"`
	ClosingDate     string           `json:"Closing_Date,omitempty"`
	Probability     int              `json:"Probability,omitempty"`
	Type            string           `json:"Type,omitempty"`
	Description     string           `json:"Description,omitempty"`
	Contact         *ContactReference `json:"Contact_Name,omitempty"`
	Account         *AccountReference `json:"Account_Name,omitempty"`
	Owner           *UserReference    `json:"Owner,omitempty"`
	CreatedBy       *UserReference    `json:"Created_By,omitempty"`
	ModifiedBy      *UserReference    `json:"Modified_By,omitempty"`
	CreatedTime     string           `json:"Created_Time,omitempty"`
	ModifiedTime    string           `json:"Modified_Time,omitempty"`
	LeadSource      string           `json:"Lead_Source,omitempty"`
	DealCurrency    string           `json:"Deal_Currency,omitempty"`
	Pipeline        string           `json:"Pipeline,omitempty"`
	StageDuration   int              `json:"StageDuration,omitempty"`
	// Custom fields
	CustomFields    map[string]interface{} `json:"-"`
}

// ContactReference represents a reference to a Contact
type ContactReference struct {
	ID   string `json:"id,omitempty"`
	Name string `json:"name,omitempty"`
}

// MarshalJSON handles custom field serialization for deals
func (d *Deal) MarshalJSON() ([]byte, error) {
	type Alias Deal
	aux := &struct {
		*Alias
	}{
		Alias: (*Alias)(d),
	}

	if d.CustomFields != nil {
		result := make(map[string]interface{})
		data, _ := json.Marshal(aux)
		json.Unmarshal(data, &result)

		for key, value := range d.CustomFields {
			result[key] = value
		}

		return json.Marshal(result)
	}

	return json.Marshal(aux)
}

// GetByContactID retrieves all deals associated with a contact
func (s *DealService) GetByContactID(ctx context.Context, contactID string) ([]Deal, error) {
	url := s.client.buildURL("/Deals/search")

	payload := map[string]interface{}{
		"criteria": map[string]interface{}{
			"field":    "Contact_Name.id",
			"operator": "equal",
			"value":    contactID,
		},
	}

	resp, err := s.client.doRequest(ctx, "POST", url, payload)
	if err != nil {
		return nil, fmt.Errorf("failed to get deals by contact: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	deals := make([]Deal, 0)
	for _, data := range result.Data {
		var deal Deal
		if err := json.Unmarshal(data, &deal); err != nil {
			s.client.logger.Error("Failed to parse deal", map[string]interface{}{"error": err})
			continue
		}
		deals = append(deals, deal)
	}

	s.client.logger.Info("Retrieved deals for contact", map[string]interface{}{
		"contactID": contactID,
		"count":     len(deals),
	})

	return deals, nil
}

// GetByContactIDWithPagination retrieves deals with pagination support
func (s *DealService) GetByContactIDWithPagination(ctx context.Context, contactID string, page, perPage int) ([]Deal, *ResponseInfo, error) {
	url := s.client.buildURL("/Deals/search")

	payload := map[string]interface{}{
		"criteria": map[string]interface{}{
			"field":    "Contact_Name.id",
			"operator": "equal",
			"value":    contactID,
		},
		"page":     page,
		"per_page": perPage,
	}

	resp, err := s.client.doRequest(ctx, "POST", url, payload)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to get deals with pagination: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, nil, err
	}

	deals := make([]Deal, 0)
	for _, data := range result.Data {
		var deal Deal
		if err := json.Unmarshal(data, &deal); err != nil {
			s.client.logger.Error("Failed to parse deal", map[string]interface{}{"error": err})
			continue
		}
		deals = append(deals, deal)
	}

	s.client.logger.Info("Retrieved deals for contact with pagination", map[string]interface{}{
		"contactID":  contactID,
		"count":      len(deals),
		"page":       page,
		"perPage":    perPage,
		"totalCount": result.Info.Count,
	})

	return deals, result.Info, nil
}

// GetByID retrieves a deal by ID
func (s *DealService) GetByID(ctx context.Context, dealID string) (*Deal, error) {
	url := s.client.buildURL(fmt.Sprintf("/Deals/%s", dealID))

	resp, err := s.client.doRequest(ctx, "GET", url, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to get deal: %w", err)
	}

	var result struct {
		Data []Deal `json:"data"`
	}

	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	if len(result.Data) == 0 {
		return nil, fmt.Errorf("deal not found: %s", dealID)
	}

	return &result.Data[0], nil
}

// List retrieves all deals with pagination
func (s *DealService) List(ctx context.Context, page, perPage int) ([]Deal, *ResponseInfo, error) {
	url := s.client.buildURL("/Deals")

	if page > 0 && perPage > 0 {
		url = fmt.Sprintf("%s?page=%d&per_page=%d", url, page, perPage)
	}

	resp, err := s.client.doRequest(ctx, "GET", url, nil)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to list deals: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, nil, err
	}

	deals := make([]Deal, 0)
	for _, data := range result.Data {
		var deal Deal
		if err := json.Unmarshal(data, &deal); err != nil {
			s.client.logger.Error("Failed to parse deal", map[string]interface{}{"error": err})
			continue
		}
		deals = append(deals, deal)
	}

	return deals, result.Info, nil
}

// SearchByStage searches for deals by stage
func (s *DealService) SearchByStage(ctx context.Context, stage string) ([]Deal, error) {
	url := s.client.buildURL("/Deals/search")

	payload := map[string]interface{}{
		"criteria": map[string]interface{}{
			"field":    "Stage",
			"operator": "equal",
			"value":    stage,
		},
	}

	resp, err := s.client.doRequest(ctx, "POST", url, payload)
	if err != nil {
		return nil, fmt.Errorf("failed to search deals by stage: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	deals := make([]Deal, 0)
	for _, data := range result.Data {
		var deal Deal
		if err := json.Unmarshal(data, &deal); err != nil {
			s.client.logger.Error("Failed to parse deal", map[string]interface{}{"error": err})
			continue
		}
		deals = append(deals, deal)
	}

	return deals, nil
}

// Create creates a new deal in Zoho CRM
func (s *DealService) Create(ctx context.Context, deal *Deal) (*Deal, error) {
	url := s.client.buildURL("/Deals")

	dealData := s.prepareDealData(deal)

	payload := UpsertRequest{
		Data: []map[string]interface{}{dealData},
	}

	resp, err := s.client.doRequest(ctx, "POST", url, payload)
	if err != nil {
		return nil, fmt.Errorf("failed to create deal: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	if len(result.Data) == 0 {
		return nil, fmt.Errorf("no data returned from Zoho API")
	}

	var createdDeal Deal
	if err := json.Unmarshal(result.Data[0], &createdDeal); err != nil {
		return nil, fmt.Errorf("failed to parse created deal: %w", err)
	}

	s.client.logger.Info("Deal created successfully", map[string]interface{}{
		"id": createdDeal.ID,
	})

	return &createdDeal, nil
}

// Update updates an existing deal in Zoho CRM
func (s *DealService) Update(ctx context.Context, deal *Deal) (*Deal, error) {
	if deal.ID == "" {
		return nil, fmt.Errorf("deal ID is required for update")
	}

	url := s.client.buildURL(fmt.Sprintf("/Deals/%s", deal.ID))

	dealData := s.prepareDealData(deal)

	payload := UpsertRequest{
		Data: []map[string]interface{}{dealData},
	}

	resp, err := s.client.doRequest(ctx, "PUT", url, payload)
	if err != nil {
		return nil, fmt.Errorf("failed to update deal: %w", err)
	}

	var result Response
	if err := s.client.parseResponse(resp, &result); err != nil {
		return nil, err
	}

	if len(result.Data) == 0 {
		return nil, fmt.Errorf("no data returned from Zoho API")
	}

	var updatedDeal Deal
	if err := json.Unmarshal(result.Data[0], &updatedDeal); err != nil {
		return nil, fmt.Errorf("failed to parse updated deal: %w", err)
	}

	s.client.logger.Info("Deal updated successfully", map[string]interface{}{
		"id": updatedDeal.ID,
	})

	return &updatedDeal, nil
}

// Delete deletes a deal from Zoho CRM
func (s *DealService) Delete(ctx context.Context, dealID string) error {
	url := s.client.buildURL(fmt.Sprintf("/Deals/%s", dealID))

	resp, err := s.client.doRequest(ctx, "DELETE", url, nil)
	if err != nil {
		return fmt.Errorf("failed to delete deal: %w", err)
	}

	if err := s.client.parseResponse(resp, nil); err != nil {
		return err
	}

	s.client.logger.Info("Deal deleted successfully", map[string]interface{}{
		"id": dealID,
	})

	return nil
}

// prepareDealData converts Deal to Zoho API format
func (s *DealService) prepareDealData(deal *Deal) map[string]interface{} {
	data := make(map[string]interface{})

	// Standard fields
	if deal.DealName != "" {
		data["Deal_Name"] = deal.DealName
	}
	if deal.Stage != "" {
		data["Stage"] = deal.Stage
	}
	if deal.Amount > 0 {
		data["Amount"] = deal.Amount
	}
	if deal.ClosingDate != "" {
		data["Closing_Date"] = deal.ClosingDate
	}
	if deal.Probability > 0 {
		data["Probability"] = deal.Probability
	}
	if deal.Type != "" {
		data["Type"] = deal.Type
	}
	if deal.Description != "" {
		data["Description"] = deal.Description
	}
	if deal.LeadSource != "" {
		data["Lead_Source"] = deal.LeadSource
	}
	if deal.DealCurrency != "" {
		data["Deal_Currency"] = deal.DealCurrency
	}
	if deal.Pipeline != "" {
		data["Pipeline"] = deal.Pipeline
	}
	if deal.StageDuration > 0 {
		data["StageDuration"] = deal.StageDuration
	}

	// Contact reference
	if deal.Contact != nil {
		data["Contact_Name"] = map[string]string{
			"id":   deal.Contact.ID,
			"name": deal.Contact.Name,
		}
	}

	// Account reference
	if deal.Account != nil {
		data["Account_Name"] = map[string]string{
			"id":   deal.Account.ID,
			"name": deal.Account.Name,
		}
	}

	// Owner reference
	if deal.Owner != nil {
		data["Owner"] = map[string]string{
			"id":   deal.Owner.ID,
			"name": deal.Owner.Name,
		}
	}

	// Custom fields
	if deal.CustomFields != nil {
		for key, value := range deal.CustomFields {
			data[key] = value
		}
	}

	return data
}
