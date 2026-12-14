package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"gorm.io/gorm"
)

// CloudAIAnalysisReportService interface defines operations for AI analysis reports
type CloudAIAnalysisReportService interface {
	// Sync operations
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudAIAnalysisReportDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudAIAnalysisReportUpsert) (CloudAIAnalysisReportSyncResult, error)

	// Tenant-based CRUD operations
	ListAIAnalysisReports(ctx context.Context, tenant *models.Tenant, limit int) ([]AIAnalysisReportDTO, error)
	GetAIAnalysisReport(ctx context.Context, tenant *models.Tenant, reportID string) (AIAnalysisReportDTO, error)
	UpsertAIAnalysisReport(ctx context.Context, tenant *models.Tenant, user *models.User, input AIAnalysisReportInput) (AIAnalysisReportDTO, error)
	DeleteAIAnalysisReport(ctx context.Context, tenant *models.Tenant, user *models.User, reportID string) error

	// User-based operations (optimized for user queries)
	ListAIAnalysisReportsByUser(ctx context.Context, user *models.User, limit int) ([]AIAnalysisReportDTO, error)
	ListAIAnalysisReportsByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]AIAnalysisReportDTO, error)
	GetAIAnalysisReportByUser(ctx context.Context, user *models.User, reportID string) (AIAnalysisReportDTO, error)
	UpsertAIAnalysisReportByUser(ctx context.Context, user *models.User, input AIAnalysisReportInput) (AIAnalysisReportDTO, error)
	DeleteAIAnalysisReportByUser(ctx context.Context, user *models.User, reportID string) error
}

// DTOs for sync operations
type CloudAIAnalysisReportDTO struct {
	ID              string                   `json:"id"`
	Title           string                   `json:"title"`
	Description     string                   `json:"description"`
	PromptID        string                   `json:"promptId"`
	PromptName      string                   `json:"promptName"`
	PromptType      string                   `json:"promptType"`
	Contacts        []map[string]interface{} `json:"contacts"`
	MessageCount    int                      `json:"messageCount"`
	Results         interface{}              `json:"results"`
	ContactDetails  []interface{}            `json:"contactDetails"`
	MarkdownContent string                   `json:"markdownContent"`
	Status          string                   `json:"status"`
	Error           string                   `json:"error"`
	UpdatedAt       string                   `json:"updatedAt"`
	Version         uint                     `json:"version"`
	Deleted         bool                     `json:"deleted"`
}

type CloudAIAnalysisReportUpsert struct {
	ID              string
	Title           string
	Description     string
	PromptID        string
	PromptName      string
	PromptType      string
	Contacts        []map[string]interface{}
	MessageCount    int
	Results         interface{}
	ContactDetails  []interface{}
	MarkdownContent string
	Status          string
	Error           string
	UpdatedAt       time.Time
	Version         uint
	Deleted         bool
}

type CloudAIAnalysisReportSyncResult struct {
	Accepted []string `json:"accepted"`
	Rejected []string `json:"rejected"`
}

// DTOs for CRUD operations
type AIAnalysisReportInput struct {
	ID              string
	Title           string
	Description     string
	PromptID        string
	PromptName      string
	PromptType      string
	Contacts        []map[string]interface{}
	MessageCount    int
	Results         interface{}
	ContactDetails  []interface{}
	MarkdownContent string
	Status          string
	Error           string
	Version         uint
}

type AIAnalysisReportDTO struct {
	ID              string                   `json:"id"`
	Title           string                   `json:"title"`
	Description     string                   `json:"description"`
	PromptID        string                   `json:"promptId"`
	PromptName      string                   `json:"promptName"`
	PromptType      string                   `json:"promptType"`
	Contacts        []map[string]interface{} `json:"contacts"`
	MessageCount    int                      `json:"messageCount"`
	Results         interface{}              `json:"results"`
	ContactDetails  []interface{}            `json:"contactDetails"`
	MarkdownContent string                   `json:"markdownContent"`
	Status          string                   `json:"status"`
	Error           string                   `json:"error"`
	Version         uint                     `json:"version"`
	CreatedAt       time.Time                `json:"createdAt"`
	UpdatedAt       time.Time                `json:"updatedAt"`
}

// Errors
var (
	ErrAIAnalysisReportInvalidInput = errors.New("invalid AI analysis report input")
	ErrAIAnalysisReportNotFound     = errors.New("AI analysis report not found")
)

// cloudAIAnalysisReportService implements CloudAIAnalysisReportService
type cloudAIAnalysisReportService struct {
	repo repositories.CloudAIAnalysisReportRepository
}

// NewCloudAIAnalysisReportService creates a new AI analysis report service
func NewCloudAIAnalysisReportService(repo repositories.CloudAIAnalysisReportRepository) CloudAIAnalysisReportService {
	return &cloudAIAnalysisReportService{repo: repo}
}

// Helper functions for model conversion

// analysisReportModelToDTO converts CloudAIAnalysisReport model to AIAnalysisReportDTO
func analysisReportModelToDTO(report *models.CloudAIAnalysisReport) (AIAnalysisReportDTO, error) {
	var contacts []map[string]interface{}
	var results interface{}
	var contactDetails []interface{}

	// Unmarshal JSONB fields
	if report.Contacts != nil {
		if err := json.Unmarshal(report.Contacts, &contacts); err != nil {
			contacts = nil
		}
	}
	if report.Results != nil {
		if err := json.Unmarshal(report.Results, &results); err != nil {
			results = nil
		}
	}
	if report.ContactDetails != nil {
		if err := json.Unmarshal(report.ContactDetails, &contactDetails); err != nil {
			contactDetails = nil
		}
	}

	return AIAnalysisReportDTO{
		ID:              report.ExternalID,
		Title:           report.Title,
		Description:     report.Description,
		PromptID:        report.PromptID,
		PromptName:      report.PromptName,
		PromptType:      report.PromptType,
		Contacts:        contacts,
		MessageCount:    report.MessageCount,
		Results:         results,
		ContactDetails:  contactDetails,
		MarkdownContent: report.MarkdownContent,
		Status:          report.Status,
		Error:           report.Error,
		Version:         report.Version,
		CreatedAt:       report.CreatedAt,
		UpdatedAt:       report.UpdatedAt,
	}, nil
}

// analysisReportModelToCloudDTO converts CloudAIAnalysisReport model to CloudAIAnalysisReportDTO
func analysisReportModelToCloudDTO(report *models.CloudAIAnalysisReport) (CloudAIAnalysisReportDTO, error) {
	var contacts []map[string]interface{}
	var results interface{}
	var contactDetails []interface{}

	// Unmarshal JSONB fields
	if report.Contacts != nil {
		if err := json.Unmarshal(report.Contacts, &contacts); err != nil {
			contacts = nil
		}
	}
	if report.Results != nil {
		if err := json.Unmarshal(report.Results, &results); err != nil {
			results = nil
		}
	}
	if report.ContactDetails != nil {
		if err := json.Unmarshal(report.ContactDetails, &contactDetails); err != nil {
			contactDetails = nil
		}
	}

	return CloudAIAnalysisReportDTO{
		ID:              report.ExternalID,
		Title:           report.Title,
		Description:     report.Description,
		PromptID:        report.PromptID,
		PromptName:      report.PromptName,
		PromptType:      report.PromptType,
		Contacts:        contacts,
		MessageCount:    report.MessageCount,
		Results:         results,
		ContactDetails:  contactDetails,
		MarkdownContent: report.MarkdownContent,
		Status:          report.Status,
		Error:           report.Error,
		UpdatedAt:       report.UpdatedAt.Format(time.RFC3339Nano),
		Version:         report.Version,
		Deleted:         report.DeletedAt.Valid,
	}, nil
}

// analysisReportInputToModel converts AIAnalysisReportInput to CloudAIAnalysisReport model
func analysisReportInputToModel(input AIAnalysisReportInput, tenantID, userID uint) (*models.CloudAIAnalysisReport, error) {
	// Marshal JSONB fields
	contactsJSON, _ := json.Marshal(input.Contacts)
	resultsJSON, _ := json.Marshal(input.Results)
	detailsJSON, _ := json.Marshal(input.ContactDetails)

	return &models.CloudAIAnalysisReport{
		TenantID:        tenantID,
		UserID:          userID,
		ExternalID:      input.ID,
		Title:           input.Title,
		Description:     input.Description,
		PromptID:        input.PromptID,
		PromptName:      input.PromptName,
		PromptType:      input.PromptType,
		Contacts:        models.JSON(contactsJSON),
		MessageCount:    input.MessageCount,
		Results:         models.JSON(resultsJSON),
		ContactDetails:  models.JSON(detailsJSON),
		MarkdownContent: input.MarkdownContent,
		Status:          input.Status,
		Error:           input.Error,
		Version:         input.Version,
	}, nil
}

// analysisReportUpsertToModel converts CloudAIAnalysisReportUpsert to CloudAIAnalysisReport model
func analysisReportUpsertToModel(input CloudAIAnalysisReportUpsert, tenantID, userID uint) (*models.CloudAIAnalysisReport, error) {
	// Marshal JSONB fields
	contactsJSON, _ := json.Marshal(input.Contacts)
	resultsJSON, _ := json.Marshal(input.Results)
	detailsJSON, _ := json.Marshal(input.ContactDetails)

	return &models.CloudAIAnalysisReport{
		TenantID:        tenantID,
		UserID:          userID,
		ExternalID:      input.ID,
		Title:           input.Title,
		Description:     input.Description,
		PromptID:        input.PromptID,
		PromptName:      input.PromptName,
		PromptType:      input.PromptType,
		Contacts:        models.JSON(contactsJSON),
		MessageCount:    input.MessageCount,
		Results:         models.JSON(resultsJSON),
		ContactDetails:  models.JSON(detailsJSON),
		MarkdownContent: input.MarkdownContent,
		Status:          input.Status,
		Error:           input.Error,
		Version:         input.Version,
	}, nil
}

// Pull retrieves AI analysis reports modified since a given time
func (s *cloudAIAnalysisReportService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudAIAnalysisReportDTO, error) {
	var reports []models.CloudAIAnalysisReport

	var err error
	if !since.IsZero() {
		reports, err = s.repo.ListByTenantIDSince(ctx, tenant.ID, since)
	} else {
		reports, err = s.repo.ListByTenantID(ctx, tenant.ID, 0) // 0 = no limit
	}

	if err != nil {
		return nil, fmt.Errorf("failed to pull AI analysis reports: %w", err)
	}

	result := make([]CloudAIAnalysisReportDTO, len(reports))
	for i, report := range reports {
		dto, err := analysisReportModelToCloudDTO(&report)
		if err != nil {
			return nil, fmt.Errorf("failed to convert report to DTO: %w", err)
		}
		result[i] = dto
	}

	return result, nil
}

// Push handles bulk upsert of AI analysis reports from client
func (s *cloudAIAnalysisReportService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudAIAnalysisReportUpsert) (CloudAIAnalysisReportSyncResult, error) {
	result := CloudAIAnalysisReportSyncResult{
		Accepted: make([]string, 0),
		Rejected: make([]string, 0),
	}

	for _, input := range inputs {
		report, err := s.repo.FindByExternalID(ctx, tenant.ID, input.ID)

		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			result.Rejected = append(result.Rejected, input.ID)
			continue
		}

		isNew := errors.Is(err, gorm.ErrRecordNotFound)

		// Version-based conflict resolution
		if !isNew && report.Version > input.Version {
			result.Rejected = append(result.Rejected, input.ID)
			continue
		}

		newReport, err := analysisReportUpsertToModel(input, tenant.ID, user.ID)
		if err != nil {
			result.Rejected = append(result.Rejected, input.ID)
			continue
		}

		if isNew {
			newReport.CreatedAt = time.Now()
			if err := s.repo.Create(ctx, newReport); err != nil {
				result.Rejected = append(result.Rejected, input.ID)
				continue
			}
		} else {
			newReport.ID = report.ID
			newReport.CreatedAt = report.CreatedAt
			newReport.DeletedAt = report.DeletedAt

			if input.Deleted {
				// Soft delete
				newReport.DeletedAt = gorm.DeletedAt{Valid: true, Time: time.Now().UTC()}
				if err := s.repo.Update(ctx, newReport); err != nil {
					result.Rejected = append(result.Rejected, input.ID)
					continue
				}
			} else {
				if err := s.repo.Update(ctx, newReport); err != nil {
					result.Rejected = append(result.Rejected, input.ID)
					continue
				}
			}
		}

		result.Accepted = append(result.Accepted, input.ID)
	}

	return result, nil
}

// ListAIAnalysisReports retrieves all reports for a tenant
func (s *cloudAIAnalysisReportService) ListAIAnalysisReports(ctx context.Context, tenant *models.Tenant, limit int) ([]AIAnalysisReportDTO, error) {
	reports, err := s.repo.ListByTenantID(ctx, tenant.ID, limit)
	if err != nil {
		return nil, fmt.Errorf("failed to list AI analysis reports: %w", err)
	}

	result := make([]AIAnalysisReportDTO, len(reports))
	for i, report := range reports {
		dto, err := analysisReportModelToDTO(&report)
		if err != nil {
			return nil, fmt.Errorf("failed to convert report to DTO: %w", err)
		}
		result[i] = dto
	}

	return result, nil
}

// GetAIAnalysisReport retrieves a single report by ID
func (s *cloudAIAnalysisReportService) GetAIAnalysisReport(ctx context.Context, tenant *models.Tenant, reportID string) (AIAnalysisReportDTO, error) {
	report, err := s.repo.FindByExternalID(ctx, tenant.ID, reportID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return AIAnalysisReportDTO{}, ErrAIAnalysisReportNotFound
		}
		return AIAnalysisReportDTO{}, fmt.Errorf("failed to get AI analysis report: %w", err)
	}

	return analysisReportModelToDTO(report)
}

// UpsertAIAnalysisReport creates or updates an analysis report
func (s *cloudAIAnalysisReportService) UpsertAIAnalysisReport(ctx context.Context, tenant *models.Tenant, user *models.User, input AIAnalysisReportInput) (AIAnalysisReportDTO, error) {
	if input.ID == "" {
		return AIAnalysisReportDTO{}, ErrAIAnalysisReportInvalidInput
	}

	newReport, err := analysisReportInputToModel(input, tenant.ID, user.ID)
	if err != nil {
		return AIAnalysisReportDTO{}, fmt.Errorf("failed to convert input to model: %w", err)
	}

	report, err := s.repo.FindByExternalID(ctx, tenant.ID, input.ID)

	isNew := errors.Is(err, gorm.ErrRecordNotFound)
	if err != nil && !isNew {
		return AIAnalysisReportDTO{}, fmt.Errorf("failed to check existing report: %w", err)
	}

	if isNew {
		newReport.CreatedAt = time.Now()
		newReport.Version = 1
		if err := s.repo.Create(ctx, newReport); err != nil {
			return AIAnalysisReportDTO{}, fmt.Errorf("failed to create AI analysis report: %w", err)
		}
	} else {
		newReport.ID = report.ID
		newReport.CreatedAt = report.CreatedAt
		newReport.DeletedAt = report.DeletedAt
		// newReport.Version = report.Version + 1
		newReport.IsDeleted = false
		newReport.DataUpdatedAt = time.Now().UTC()
		if err := s.repo.Update(ctx, newReport); err != nil {
			return AIAnalysisReportDTO{}, fmt.Errorf("failed to update AI analysis report: %w", err)
		}
	}

	return analysisReportModelToDTO(newReport)
}

// DeleteAIAnalysisReport soft deletes an analysis report
func (s *cloudAIAnalysisReportService) DeleteAIAnalysisReport(ctx context.Context, tenant *models.Tenant, user *models.User, reportID string) error {
	report, err := s.repo.FindByExternalID(ctx, tenant.ID, reportID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAIAnalysisReportNotFound
		}
		return fmt.Errorf("failed to find AI analysis report: %w", err)
	}

	// Soft delete
	report.DeletedAt = gorm.DeletedAt{Time: time.Now().UTC(), Valid: true}
	report.Version++
	report.IsDeleted = true
	report.DataUpdatedAt = time.Now().UTC()
	return s.repo.Update(ctx, report)
}

// User-based operations

// ListAIAnalysisReportsByUser retrieves all reports for a user
func (s *cloudAIAnalysisReportService) ListAIAnalysisReportsByUser(ctx context.Context, user *models.User, limit int) ([]AIAnalysisReportDTO, error) {
	reports, err := s.repo.ListByUserID(ctx, user.ID, limit)
	if err != nil {
		return nil, fmt.Errorf("failed to list AI analysis reports: %w", err)
	}

	result := make([]AIAnalysisReportDTO, len(reports))
	for i, report := range reports {
		dto, err := analysisReportModelToDTO(&report)
		if err != nil {
			return nil, fmt.Errorf("failed to convert report to DTO: %w", err)
		}
		result[i] = dto
	}

	return result, nil
}

// ListAIAnalysisReportsByUserAndSince retrieves reports for a user modified since a given time
func (s *cloudAIAnalysisReportService) ListAIAnalysisReportsByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]AIAnalysisReportDTO, error) {
	var reports []models.CloudAIAnalysisReport
	var err error

	if !since.IsZero() {
		reports, err = s.repo.ListByUserIDSince(ctx, user.ID, since)
	} else {
		reports, err = s.repo.ListByUserID(ctx, user.ID, 0) // 0 = no limit
	}

	if err != nil {
		return nil, fmt.Errorf("failed to pull AI analysis reports: %w", err)
	}

	result := make([]AIAnalysisReportDTO, len(reports))
	for i, report := range reports {
		dto, err := analysisReportModelToDTO(&report)
		if err != nil {
			return nil, fmt.Errorf("failed to convert report to DTO: %w", err)
		}
		result[i] = dto
	}

	return result, nil
}

// GetAIAnalysisReportByUser retrieves a single report by ID for a user
func (s *cloudAIAnalysisReportService) GetAIAnalysisReportByUser(ctx context.Context, user *models.User, reportID string) (AIAnalysisReportDTO, error) {
	report, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, reportID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return AIAnalysisReportDTO{}, ErrAIAnalysisReportNotFound
		}
		return AIAnalysisReportDTO{}, fmt.Errorf("failed to get AI analysis report: %w", err)
	}

	return analysisReportModelToDTO(report)
}

// UpsertAIAnalysisReportByUser creates or updates an analysis report for a user
func (s *cloudAIAnalysisReportService) UpsertAIAnalysisReportByUser(ctx context.Context, user *models.User, input AIAnalysisReportInput) (AIAnalysisReportDTO, error) {
	if input.ID == "" {
		return AIAnalysisReportDTO{}, ErrAIAnalysisReportInvalidInput
	}

	newReport, err := analysisReportInputToModel(input, user.TenantID, user.ID)
	if err != nil {
		return AIAnalysisReportDTO{}, fmt.Errorf("failed to convert input to model: %w", err)
	}

	report, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, input.ID)

	isNew := errors.Is(err, gorm.ErrRecordNotFound)
	if err != nil && !isNew {
		return AIAnalysisReportDTO{}, fmt.Errorf("failed to check existing report: %w", err)
	}

	if isNew {
		newReport.CreatedAt = time.Now()
		newReport.Version = 1
		newReport.DataUpdatedAt = time.Now().UTC()
		if err := s.repo.Create(ctx, newReport); err != nil {
			return AIAnalysisReportDTO{}, fmt.Errorf("failed to create AI analysis report: %w", err)
		}
	} else {
		newReport.ID = report.ID
		newReport.CreatedAt = report.CreatedAt
		newReport.DeletedAt = report.DeletedAt
		// newReport.Version = report.Version + 1
		if err := s.repo.Update(ctx, newReport); err != nil {
			return AIAnalysisReportDTO{}, fmt.Errorf("failed to update AI analysis report: %w", err)
		}
	}

	return analysisReportModelToDTO(newReport)
}

// DeleteAIAnalysisReportByUser soft deletes an analysis report for a user
func (s *cloudAIAnalysisReportService) DeleteAIAnalysisReportByUser(ctx context.Context, user *models.User, reportID string) error {
	report, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, reportID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAIAnalysisReportNotFound
		}
		return fmt.Errorf("failed to find AI analysis report: %w", err)
	}

	// Soft delete
	report.DeletedAt = gorm.DeletedAt{Time: time.Now().UTC(), Valid: true}
	report.Version++
	report.UpdatedAt = time.Now().UTC()

	return s.repo.Update(ctx, report)
}
