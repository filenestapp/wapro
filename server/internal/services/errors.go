package services

import "errors"

// Common error definitions for media services
var (
	ErrMediaNotFound     = errors.New("media not found")
	ErrMediaTagNotFound   = errors.New("media tag not found")
	ErrTagNotFound       = errors.New("tag not found")
	ErrInvalidMediaType  = errors.New("invalid media type")
	ErrInvalidTagColor   = errors.New("invalid tag color format")
	ErrDuplicateMedia   = errors.New("duplicate media")
	ErrDuplicateTag     = errors.New("duplicate tag")
)