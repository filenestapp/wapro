# Service Layer Refactoring Guide

## Overview

After expanding the payload fields in the models, the service layer needs to be updated to work directly with model fields instead of JSON encoding/decoding.

## Changes Required

### 1. Remove JSON Payload Operations

**Before:**
```go
// Encode to JSON payload
payloadJSON, err := json.Marshal(payload)
prompt.Payload = string(payloadJSON)

// Decode from JSON payload
var payload map[string]any
json.Unmarshal([]byte(prompt.Payload), &payload)
```

**After:**
```go
// Direct field assignment
prompt.Name = input.Name
prompt.Content = input.Content
prompt.Type = input.Type
// ... etc
```

### 2. Helper Function Refactoring

#### CloudAIPrompt Service

**Old Helper Functions (Remove):**
- `encodeAIPromptPayload(input AIPromptInput) (map[string]any, error)`
- `decodeAIPromptPayload(payload map[string]any) AIPromptInput`

**New Helper Functions (Add):**

```go
// modelToDTO converts CloudAIPrompt model to AIPromptDTO
func modelToDTO(prompt *models.CloudAIPrompt) AIPromptDTO {
    return AIPromptDTO{
        ID:          prompt.ExternalID,
        Name:        prompt.Name,
        Content:     prompt.Content,
        Type:        prompt.Type,
        Description: prompt.Description,
        IsBuiltIn:   prompt.IsBuiltIn,
        IsActive:    prompt.IsActive,
        UsageCount:  prompt.UsageCount,
        Version:     prompt.Version,
        UpdatedAt:   prompt.UpdatedAt,
        CreatedAt:   prompt.CreatedAt,
    }
}

// inputToModel converts AIPromptInput to CloudAIPrompt model
func inputToModel(input AIPromptInput, tenantID, userID uint) *models.CloudAIPrompt {
    return &models.CloudAIPrompt{
        TenantID:    tenantID,
        UserID:      userID,
        ExternalID:  input.ID,
        Name:        input.Name,
        Content:     input.Content,
        Type:        input.Type,
        Description: input.Description,
        IsBuiltIn:   input.IsBuiltIn,
        IsActive:    input.IsActive,
        UsageCount:  input.UsageCount,
        Version:     input.Version,
    }
}
```

#### CloudAIAnalysisReport Service

**Old Helper Functions (Remove):**
- `encodeAIAnalysisReportPayload(input AIAnalysisReportInput) (map[string]any, error)`
- `decodeAIAnalysisReportPayload(payload map[string]any) AIAnalysisReportInput`

**New Helper Functions (Add):**

```go
// modelToDTO converts CloudAIAnalysisReport model to AIAnalysisReportDTO
func reportModelToDTO(report *models.CloudAIAnalysisReport) (AIAnalysisReportDTO, error) {
    var contacts []map[string]interface{}
    var results interface{}
    var contactDetails []interface{}

    // Unmarshal JSONB fields
    if report.Contacts != nil {
        json.Unmarshal(report.Contacts, &contacts)
    }
    if report.Results != nil {
        json.Unmarshal(report.Results, &results)
    }
    if report.ContactDetails != nil {
        json.Unmarshal(report.ContactDetails, &contactDetails)
    }

    return AIAnalysisReportDTO{
        ID:             report.ExternalID,
        Title:          report.Title,
        Description:    report.Description,
        PromptID:       report.PromptID,
        PromptName:     report.PromptName,
        PromptType:     report.PromptType,
        Contacts:       contacts,
        MessageCount:   report.MessageCount,
        Results:        results,
        ContactDetails: contactDetails,
        Status:         report.Status,
        Error:          report.Error,
        Version:        report.Version,
        UpdatedAt:      report.UpdatedAt,
        CreatedAt:      report.CreatedAt,
    }, nil
}

// inputToModel converts AIAnalysisReportInput to CloudAIAnalysisReport model
func reportInputToModel(input AIAnalysisReportInput, tenantID, userID uint) (*models.CloudAIAnalysisReport, error) {
    // Marshal JSONB fields
    contactsJSON, _ := json.Marshal(input.Contacts)
    resultsJSON, _ := json.Marshal(input.Results)
    detailsJSON, _ := json.Marshal(input.ContactDetails)

    return &models.CloudAIAnalysisReport{
        TenantID:       tenantID,
        UserID:         userID,
        ExternalID:     input.ID,
        Title:          input.Title,
        Description:    input.Description,
        PromptID:       input.PromptID,
        PromptName:     input.PromptName,
        PromptType:     input.PromptType,
        Contacts:       models.JSON(contactsJSON),
        MessageCount:   input.MessageCount,
        Results:        models.JSON(resultsJSON),
        ContactDetails: models.JSON(detailsJSON),
        Status:         input.Status,
        Error:          input.Error,
        Version:        input.Version,
    }, nil
}
```

### 3. Method Updates

#### Example: UpsertAIPrompt Method

**Before:**
```go
func (s *cloudAIPromptService) UpsertAIPrompt(ctx context.Context, tenant *models.Tenant, user *models.User, input AIPromptInput) (AIPromptDTO, error) {
    // Encode to payload
    payload, err := encodeAIPromptPayload(input)
    if err != nil {
        return AIPromptDTO{}, err
    }

    payloadJSON, err := json.Marshal(payload)
    if err != nil {
        return AIPromptDTO{}, err
    }

    prompt := &models.CloudAIPrompt{
        TenantID:   tenant.ID,
        UserID:     user.ID,
        ExternalID: input.ID,
        Payload:    string(payloadJSON),
        Version:    input.Version,
    }

    // ... DB operations ...
}
```

**After:**
```go
func (s *cloudAIPromptService) UpsertAIPrompt(ctx context.Context, tenant *models.Tenant, user *models.User, input AIPromptInput) (AIPromptDTO, error) {
    // Direct model creation
    prompt := inputToModel(input, tenant.ID, user.ID)

    // DB operations remain the same
    var existing models.CloudAIPrompt
    result := s.db.Where("tenant_id = ? AND external_id = ?", tenant.ID, input.ID).First(&existing)

    if result.Error != nil {
        if errors.Is(result.Error, gorm.ErrRecordNotFound) {
            // Create new
            if err := s.db.Create(prompt).Error; err != nil {
                return AIPromptDTO{}, err
            }
        } else {
            return AIPromptDTO{}, result.Error
        }
    } else {
        // Update existing
        prompt.ID = existing.ID
        prompt.CreatedAt = existing.CreatedAt
        if err := s.db.Save(prompt).Error; err != nil {
            return AIPromptDTO{}, err
        }
    }

    // Convert to DTO
    return modelToDTO(prompt), nil
}
```

### 4. Query Updates

**Before:**
```go
var prompts []models.CloudAIPrompt
s.db.Where("tenant_id = ? AND deleted_at IS NULL", tenant.ID).Find(&prompts)

for _, prompt := range prompts {
    var payload map[string]any
    json.Unmarshal([]byte(prompt.Payload), &payload)
    input := decodeAIPromptPayload(payload)
    dto := AIPromptDTO{
        ID:   prompt.ExternalID,
        Name: input.Name,
        // ...
    }
    dtos = append(dtos, dto)
}
```

**After:**
```go
var prompts []models.CloudAIPrompt
s.db.Where("tenant_id = ? AND deleted_at IS NULL", tenant.ID).Find(&prompts)

for _, prompt := range prompts {
    dto := modelToDTO(&prompt)
    dtos = append(dtos, dto)
}
```

### 5. Testing Updates

Update tests to use direct field access:

```go
// Test data creation
prompt := &models.CloudAIPrompt{
    TenantID:    1,
    UserID:      1,
    ExternalID:  "test-123",
    Name:        "Test Prompt",
    Content:     "Test content",
    Type:        "custom",
    Description: "Test description",
    IsBuiltIn:   false,
    IsActive:    true,
    UsageCount:  0,
    Version:     1,
}

// Assertions
assert.Equal(t, "Test Prompt", prompt.Name)
assert.Equal(t, "custom", prompt.Type)
assert.True(t, prompt.IsActive)
```

## Benefits of Refactoring

1. **Simpler Code**: No JSON encode/decode overhead
2. **Better Performance**: Direct field access is faster
3. **Type Safety**: Database enforces types
4. **Easier Debugging**: Clear field names in queries
5. **Better IDE Support**: Autocomplete works properly

## Migration Checklist

- [ ] Update model files (✓ Already done)
- [ ] Run database migration scripts
- [ ] Add new helper functions (modelToDTO, inputToModel)
- [ ] Update all service methods
- [ ] Remove old encode/decode functions
- [ ] Update tests
- [ ] Test CRUD operations
- [ ] Test sync operations (Pull/Push)
- [ ] Verify JSONB field handling (for AIAnalysisReport)
- [ ] Update API documentation

## Backward Compatibility

If you need to maintain backward compatibility temporarily:

1. Keep old payload field as deprecated
2. Add migration code that populates both
3. Gradually migrate clients to use new structure
4. Remove payload field in next major version

## Rollback Plan

If issues arise:

1. Use rollback SQL script to restore payload structure
2. Revert model files: `git checkout HEAD -- internal/models/`
3. Revert service files to use payload
4. Investigate and fix issues
5. Re-attempt migration

---

**Last Updated**: 2025-11-11
**Refactor Version**: v1.0.0
