package services

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
)

// generateRandomString generates a random string of specified length
func generateRandomString(length int) string {
	bytes := make([]byte, length/2)
	if _, err := rand.Read(bytes); err != nil {
		// Fallback to simple pattern if crypto rand fails
		return fmt.Sprintf("%d", length) + "fallback"
	}
	return hex.EncodeToString(bytes)
}

// parseStringToUint converts string to uint with proper error handling
func parseStringToUint(s string) (uint, error) {
	if s == "" {
		return 0, fmt.Errorf("empty string cannot be converted to uint")
	}

	// Remove any whitespace
	s = strings.TrimSpace(s)

	// Try to parse as uint
	val, err := strconv.ParseUint(s, 10, 32)
	if err != nil {
		return 0, fmt.Errorf("invalid uint format: %w", err)
	}

	return uint(val), nil
}

// parseStringToUint64 converts string to uint64 with proper error handling
func parseStringToUint64(s string) (uint64, error) {
	if s == "" {
		return 0, fmt.Errorf("empty string cannot be converted to uint64")
	}

	// Remove any whitespace
	s = strings.TrimSpace(s)

	// Try to parse as uint64
	val, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("invalid uint64 format: %w", err)
	}

	return val, nil
}

// isValidTagColor checks if a color string is valid (hex format)
func isValidTagColor(color string) bool {
	if color == "" {
		return true // Empty color is allowed
	}

	// Should start with # and have 3 or 6 hex digits
	if !strings.HasPrefix(color, "#") {
		return false
	}

	hexPart := strings.TrimPrefix(color, "#")
	if len(hexPart) != 3 && len(hexPart) != 6 {
		return false
	}

	// Check if all remaining characters are valid hex
	_, err := hex.DecodeString(hexPart)
	return err == nil
}

// validateMediaType checks if media type is valid
func validateMediaType(mediaType string) bool {
	validTypes := []string{"image", "video", "audio", "document", "other"}
	for _, validType := range validTypes {
		if mediaType == validType {
			return true
		}
	}
	return false
}