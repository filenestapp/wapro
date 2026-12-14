package zoho

import "fmt"

// Error types for Zoho SDK
var (
	// ErrEmptyAuthToken is returned when auth token is empty
	ErrEmptyAuthToken = fmt.Errorf("auth token cannot be empty")

	// ErrInvalidConfig is returned when configuration is invalid
	ErrInvalidConfig = fmt.Errorf("invalid configuration")

	// ErrEmptyResponse is returned when API returns empty response
	ErrEmptyResponse = fmt.Errorf("empty response from Zoho API")

	// ErrContactNotFound is returned when contact is not found
	ErrContactNotFound = fmt.Errorf("contact not found")

	// ErrDealNotFound is returned when deal is not found
	ErrDealNotFound = fmt.Errorf("deal not found")

	// ErrMissingContactID is returned when contact ID is missing
	ErrMissingContactID = fmt.Errorf("contact ID is required")

	// ErrMissingDealID is returned when deal ID is missing
	ErrMissingDealID = fmt.Errorf("deal ID is required")
)

// APIError represents an error returned by the Zoho API
type APIError struct {
	StatusCode int
	Message    string
	Details    string
}

func (e *APIError) Error() string {
	if e.Details != "" {
		return fmt.Sprintf("Zoho API error (status %d): %s - %s", e.StatusCode, e.Message, e.Details)
	}
	return fmt.Sprintf("Zoho API error (status %d): %s", e.StatusCode, e.Message)
}

// NewAPIError creates a new APIError
func NewAPIError(statusCode int, message, details string) *APIError {
	return &APIError{
		StatusCode: statusCode,
		Message:    message,
		Details:    details,
	}
}

// IsNotFound checks if an error is a "not found" error
func IsNotFound(err error) bool {
	return err == ErrContactNotFound || err == ErrDealNotFound
}

// IsInvalidInput checks if an error is due to invalid input
func IsInvalidInput(err error) bool {
	return err == ErrMissingContactID || err == ErrMissingDealID || err == ErrEmptyAuthToken
}

// IsAPIError checks if an error is an API error
func IsAPIError(err error) bool {
	_, ok := err.(*APIError)
	return ok
}

// ValidationError represents a validation error
type ValidationError struct {
	Field   string
	Message string
}

func (e *ValidationError) Error() string {
	return fmt.Sprintf("validation error for field '%s': %s", e.Field, e.Message)
}

// NewValidationError creates a new ValidationError
func NewValidationError(field, message string) *ValidationError {
	return &ValidationError{
		Field:   field,
		Message: message,
	}
}
