package services

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	desktopUpdateMetadataMaxSize = 1 << 20
	desktopUpdateMaxArtifactSize = 5 << 30
	desktopUpdateArtifactCache   = "public, max-age=31536000, immutable"
	desktopUpdateMetadataCache   = "public, max-age=60, must-revalidate"
	desktopUpdateIndexLimit      = 3
)

var (
	ErrInvalidDesktopUpdate    = errors.New("invalid desktop update release")
	ErrDesktopUpdateIncomplete = errors.New("desktop update release is incomplete")
	ErrDesktopUpdateNotFound   = errors.New("desktop update release not found")

	desktopUpdateVersionPattern = regexp.MustCompile(`^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$`)
	desktopUpdateFilePattern    = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z._+() -]{0,199}$`)
)

// DesktopUpdateStorage captures the R2 operations used by update publishing.
type DesktopUpdateStorage interface {
	GetPresignedUploadURL(
		ctx context.Context,
		fileKey, contentType, contentMD5, cacheControl string,
		contentLength int64,
		expiration time.Duration,
	) (*PresignedUpload, error)
	HeadObject(ctx context.Context, fileKey string) (*StoredObject, error)
	UploadBytes(ctx context.Context, data []byte, fileKey, contentType, cacheControl string) error
	ReadObject(ctx context.Context, fileKey string, maxSize int64) ([]byte, *StoredObject, error)
	ListObjectKeys(ctx context.Context, prefix string, limit int) ([]string, error)
	GetDownloadURL(ctx context.Context, fileKey, method string, expiration time.Duration) (string, error)
}

// DesktopUpdateIndexCache stores generated release indexes.
type DesktopUpdateIndexCache interface {
	Get(ctx context.Context, key string) ([]byte, error)
	Set(ctx context.Context, key string, value []byte) error
}

// DesktopUpdateArtifact describes one immutable release object.
type DesktopUpdateArtifact struct {
	Name              string `json:"name"`
	Size              int64  `json:"size"`
	SHA512            string `json:"sha512"`
	MD5               string `json:"md5"`
	ContentType       string `json:"contentType"`
	IncludeInMetadata bool   `json:"includeInMetadata"`
	DownloadPath      string `json:"downloadPath,omitempty"`
}

// DesktopUpdateRelease describes a platform-specific release.
type DesktopUpdateRelease struct {
	Channel         string                  `json:"channel"`
	Version         string                  `json:"version"`
	Platform        string                  `json:"platform"`
	ReleaseDate     time.Time               `json:"releaseDate"`
	PublishedAt     *time.Time              `json:"publishedAt,omitempty"`
	PrimaryArtifact string                  `json:"primaryArtifact"`
	ReleaseNotes    string                  `json:"releaseNotes,omitempty"`
	Artifacts       []DesktopUpdateArtifact `json:"artifacts"`
}

// DesktopUpdateReleaseList contains published releases for one platform.
type DesktopUpdateReleaseList struct {
	Channel  string                 `json:"channel"`
	Platform string                 `json:"platform"`
	Releases []DesktopUpdateRelease `json:"releases"`
}

// DesktopUpdateUpload is a direct-to-R2 upload instruction.
type DesktopUpdateUpload struct {
	Name      string            `json:"name"`
	ObjectKey string            `json:"objectKey"`
	URL       string            `json:"url"`
	Headers   map[string]string `json:"headers"`
	ExpiresAt time.Time         `json:"expiresAt"`
}

// PreparedDesktopUpdate contains validated release data and upload URLs.
type PreparedDesktopUpdate struct {
	Release DesktopUpdateRelease  `json:"release"`
	Uploads []DesktopUpdateUpload `json:"uploads"`
}

// DesktopUpdateService publishes and serves desktop update metadata.
type DesktopUpdateService struct {
	storage        DesktopUpdateStorage
	indexCache     DesktopUpdateIndexCache
	prefix         string
	uploadExpiry   time.Duration
	downloadExpiry time.Duration
}

// NewDesktopUpdateService creates a desktop update release service.
func NewDesktopUpdateService(
	storage DesktopUpdateStorage,
	prefix string,
	uploadExpiry, downloadExpiry time.Duration,
	indexCaches ...DesktopUpdateIndexCache,
) *DesktopUpdateService {
	prefix = strings.Trim(strings.TrimSpace(prefix), "/")
	if prefix == "" {
		prefix = "desktop-updates"
	}
	if uploadExpiry <= 0 {
		uploadExpiry = time.Hour
	}
	if downloadExpiry <= 0 {
		downloadExpiry = time.Hour
	}

	service := &DesktopUpdateService{
		storage:        storage,
		prefix:         prefix,
		uploadExpiry:   uploadExpiry,
		downloadExpiry: downloadExpiry,
	}
	if len(indexCaches) > 0 {
		service.indexCache = indexCaches[0]
	}
	return service
}

// PrepareRelease validates a release and creates direct upload URLs.
func (s *DesktopUpdateService) PrepareRelease(
	ctx context.Context,
	release DesktopUpdateRelease,
) (*PreparedDesktopUpdate, error) {
	normalized, err := normalizeDesktopUpdateRelease(release)
	if err != nil {
		return nil, err
	}

	uploads := make([]DesktopUpdateUpload, 0, len(normalized.Artifacts))
	for i := range normalized.Artifacts {
		artifact := &normalized.Artifacts[i]
		objectKey := s.artifactKey(normalized, artifact.Name)
		presigned, err := s.storage.GetPresignedUploadURL(
			ctx,
			objectKey,
			artifact.ContentType,
			artifact.MD5,
			desktopUpdateArtifactCache,
			artifact.Size,
			s.uploadExpiry,
		)
		if err != nil {
			return nil, fmt.Errorf("prepare upload for %s: %w", artifact.Name, err)
		}

		uploads = append(uploads, DesktopUpdateUpload{
			Name:      artifact.Name,
			ObjectKey: objectKey,
			URL:       presigned.URL,
			Headers:   presigned.Headers,
			ExpiresAt: presigned.ExpiresAt,
		})
	}

	return &PreparedDesktopUpdate{
		Release: normalized,
		Uploads: uploads,
	}, nil
}

// PublishRelease verifies uploaded objects and advances the latest metadata.
func (s *DesktopUpdateService) PublishRelease(
	ctx context.Context,
	release DesktopUpdateRelease,
) (*DesktopUpdateRelease, error) {
	normalized, err := normalizeDesktopUpdateRelease(release)
	if err != nil {
		return nil, err
	}

	for i := range normalized.Artifacts {
		artifact := &normalized.Artifacts[i]
		objectKey := s.artifactKey(normalized, artifact.Name)
		stored, err := s.storage.HeadObject(ctx, objectKey)
		if err != nil {
			return nil, fmt.Errorf(
				"%w: artifact %s is missing: %v",
				ErrDesktopUpdateIncomplete,
				artifact.Name,
				err,
			)
		}
		if stored.Size != artifact.Size {
			return nil, fmt.Errorf(
				"%w: artifact %s has size %d, expected %d",
				ErrDesktopUpdateIncomplete,
				artifact.Name,
				stored.Size,
				artifact.Size,
			)
		}

		expectedMD5, _ := base64.StdEncoding.DecodeString(artifact.MD5)
		expectedETag := hex.EncodeToString(expectedMD5)
		if strings.Trim(stored.ETag, `"`) != expectedETag {
			return nil, fmt.Errorf(
				"%w: artifact %s failed the MD5 integrity check",
				ErrDesktopUpdateIncomplete,
				artifact.Name,
			)
		}

		artifact.DownloadPath = s.artifactDownloadPath(normalized, artifact.Name)
	}

	publishedAt := time.Now().UTC()
	normalized.PublishedAt = &publishedAt
	releaseJSON, err := json.MarshalIndent(normalized, "", "  ")
	if err != nil {
		return nil, fmt.Errorf("encode desktop release metadata: %w", err)
	}
	releaseJSON = append(releaseJSON, '\n')

	feedYAML, err := buildDesktopUpdateYAML(normalized)
	if err != nil {
		return nil, err
	}

	if err := s.storage.UploadBytes(
		ctx,
		releaseJSON,
		s.releaseManifestKey(normalized),
		"application/json; charset=utf-8",
		desktopUpdateArtifactCache,
	); err != nil {
		return nil, fmt.Errorf("store immutable release manifest: %w", err)
	}
	if _, err := s.rebuildReleaseIndex(
		ctx,
		normalized.Channel,
		normalized.Platform,
	); err != nil {
		return nil, fmt.Errorf("rebuild desktop release index: %w", err)
	}
	if err := s.storage.UploadBytes(
		ctx,
		feedYAML,
		s.latestMetadataKey(normalized.Channel, normalized.Platform),
		"application/yaml; charset=utf-8",
		desktopUpdateMetadataCache,
	); err != nil {
		return nil, fmt.Errorf("store updater metadata: %w", err)
	}
	if err := s.storage.UploadBytes(
		ctx,
		releaseJSON,
		s.latestJSONKey(normalized.Channel, normalized.Platform),
		"application/json; charset=utf-8",
		desktopUpdateMetadataCache,
	); err != nil {
		return nil, fmt.Errorf("store latest release metadata: %w", err)
	}

	return &normalized, nil
}

// GetLatestRelease returns the latest JSON manifest for a platform.
func (s *DesktopUpdateService) GetLatestRelease(
	ctx context.Context,
	channel, platform string,
) ([]byte, error) {
	channel, platform, err := normalizeChannelAndPlatform(channel, platform)
	if err != nil {
		return nil, err
	}
	data, _, err := s.storage.ReadObject(
		ctx,
		s.latestJSONKey(channel, platform),
		desktopUpdateMetadataMaxSize,
	)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrDesktopUpdateNotFound, err)
	}
	return data, nil
}

// ListReleases returns published release manifests newest first.
func (s *DesktopUpdateService) ListReleases(
	ctx context.Context,
	channel, platform string,
	limit int,
) (*DesktopUpdateReleaseList, error) {
	channel, platform, err := normalizeChannelAndPlatform(channel, platform)
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = desktopUpdateIndexLimit
	}
	if limit > desktopUpdateIndexLimit {
		limit = desktopUpdateIndexLimit
	}

	index, err := s.loadReleaseIndex(ctx, channel, platform)
	if err != nil {
		return nil, err
	}
	if len(index.Releases) > limit {
		index.Releases = index.Releases[:limit]
	}
	return index, nil
}

func (s *DesktopUpdateService) loadReleaseIndex(
	ctx context.Context,
	channel, platform string,
) (*DesktopUpdateReleaseList, error) {
	cacheKey := s.releaseIndexCacheKey(channel, platform)
	if s.indexCache != nil {
		if data, err := s.indexCache.Get(ctx, cacheKey); err == nil {
			index, decodeErr := decodeDesktopUpdateReleaseIndex(
				data,
				channel,
				platform,
			)
			if decodeErr == nil {
				return index, nil
			}
		}
	}

	data, _, err := s.storage.ReadObject(
		ctx,
		s.releaseIndexKey(channel, platform),
		desktopUpdateMetadataMaxSize,
	)
	if err == nil {
		index, decodeErr := decodeDesktopUpdateReleaseIndex(
			data,
			channel,
			platform,
		)
		if decodeErr == nil {
			s.cacheReleaseIndex(ctx, cacheKey, data)
			return index, nil
		}
	}

	return s.rebuildReleaseIndex(ctx, channel, platform)
}

func (s *DesktopUpdateService) rebuildReleaseIndex(
	ctx context.Context,
	channel, platform string,
) (*DesktopUpdateReleaseList, error) {
	prefix := strings.Join([]string{
		s.prefix,
		channel,
		"releases",
	}, "/") + "/"
	keys, err := s.storage.ListObjectKeys(ctx, prefix, 1000)
	if err != nil {
		return nil, fmt.Errorf("list desktop release manifests: %w", err)
	}

	manifestSuffix := "/" + platform + "/release.json"
	releases := make([]DesktopUpdateRelease, 0)
	for _, key := range keys {
		if !strings.HasSuffix(key, manifestSuffix) {
			continue
		}
		data, _, err := s.storage.ReadObject(
			ctx,
			key,
			desktopUpdateMetadataMaxSize,
		)
		if err != nil {
			return nil, fmt.Errorf("read desktop release manifest %s: %w", key, err)
		}

		var release DesktopUpdateRelease
		if err := json.Unmarshal(data, &release); err != nil {
			return nil, fmt.Errorf("decode desktop release manifest %s: %w", key, err)
		}
		if release.Channel != channel || release.Platform != platform ||
			!desktopUpdateVersionPattern.MatchString(release.Version) {
			continue
		}
		releases = append(releases, release)
	}

	sort.SliceStable(releases, func(i, j int) bool {
		left := desktopUpdateSortTime(releases[i])
		right := desktopUpdateSortTime(releases[j])
		if !left.Equal(right) {
			return left.After(right)
		}
		return compareDesktopUpdateVersions(
			releases[i].Version,
			releases[j].Version,
		) > 0
	})
	if len(releases) > desktopUpdateIndexLimit {
		releases = releases[:desktopUpdateIndexLimit]
	}

	index := &DesktopUpdateReleaseList{
		Channel:  channel,
		Platform: platform,
		Releases: releases,
	}
	data, err := json.MarshalIndent(index, "", "  ")
	if err != nil {
		return nil, fmt.Errorf("encode desktop release index: %w", err)
	}
	data = append(data, '\n')
	if err := s.storage.UploadBytes(
		ctx,
		data,
		s.releaseIndexKey(channel, platform),
		"application/json; charset=utf-8",
		desktopUpdateMetadataCache,
	); err != nil {
		return nil, fmt.Errorf("store desktop release index: %w", err)
	}
	s.cacheReleaseIndex(
		ctx,
		s.releaseIndexCacheKey(channel, platform),
		data,
	)
	return index, nil
}

func (s *DesktopUpdateService) cacheReleaseIndex(
	ctx context.Context,
	key string,
	data []byte,
) {
	if s.indexCache == nil {
		return
	}
	if err := s.indexCache.Set(ctx, key, data); err != nil {
		log.Printf("desktop update index cache write failed: %v", err)
	}
}

func decodeDesktopUpdateReleaseIndex(
	data []byte,
	channel, platform string,
) (*DesktopUpdateReleaseList, error) {
	var index DesktopUpdateReleaseList
	if err := json.Unmarshal(data, &index); err != nil {
		return nil, fmt.Errorf("decode desktop release index: %w", err)
	}
	if index.Channel != channel || index.Platform != platform ||
		len(index.Releases) > desktopUpdateIndexLimit {
		return nil, errors.New("desktop release index does not match the request")
	}
	for _, release := range index.Releases {
		if release.Channel != channel || release.Platform != platform ||
			!desktopUpdateVersionPattern.MatchString(release.Version) {
			return nil, errors.New("desktop release index contains invalid entries")
		}
	}
	return &index, nil
}

// GetUpdaterMetadata returns electron-updater YAML metadata.
func (s *DesktopUpdateService) GetUpdaterMetadata(
	ctx context.Context,
	channel, metadataName string,
) ([]byte, string, error) {
	platform, err := platformForMetadataName(metadataName)
	if err != nil {
		return nil, "", err
	}
	channel, platform, err = normalizeChannelAndPlatform(channel, platform)
	if err != nil {
		return nil, "", err
	}
	data, object, err := s.storage.ReadObject(
		ctx,
		s.latestMetadataKey(channel, platform),
		desktopUpdateMetadataMaxSize,
	)
	if err != nil {
		return nil, "", fmt.Errorf("%w: %v", ErrDesktopUpdateNotFound, err)
	}
	contentType := object.ContentType
	if contentType == "" {
		contentType = "application/yaml; charset=utf-8"
	}
	return data, contentType, nil
}

// GetArtifactDownloadURL validates an artifact path and returns an R2 URL.
func (s *DesktopUpdateService) GetArtifactDownloadURL(
	ctx context.Context,
	channel, version, platform, filename, method string,
) (string, error) {
	channel, platform, err := normalizeChannelAndPlatform(channel, platform)
	if err != nil {
		return "", err
	}
	version = strings.TrimSpace(version)
	filename = strings.TrimSpace(filename)
	if !desktopUpdateVersionPattern.MatchString(version) {
		return "", fmt.Errorf(
			"%w: version must use semantic version syntax",
			ErrInvalidDesktopUpdate,
		)
	}
	if !desktopUpdateFilePattern.MatchString(filename) ||
		strings.ContainsAny(filename, `/\`) {
		return "", fmt.Errorf(
			"%w: invalid artifact filename %q",
			ErrInvalidDesktopUpdate,
			filename,
		)
	}

	release := DesktopUpdateRelease{
		Channel:  channel,
		Version:  version,
		Platform: platform,
	}
	manifestData, _, err := s.storage.ReadObject(
		ctx,
		s.releaseManifestKey(release),
		desktopUpdateMetadataMaxSize,
	)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrDesktopUpdateNotFound, err)
	}
	var publishedRelease DesktopUpdateRelease
	if err := json.Unmarshal(manifestData, &publishedRelease); err != nil {
		return "", fmt.Errorf("decode desktop release manifest: %w", err)
	}
	artifactPublished := false
	for _, artifact := range publishedRelease.Artifacts {
		if artifact.Name == filename {
			artifactPublished = true
			break
		}
	}
	if !artifactPublished {
		return "", fmt.Errorf(
			"%w: artifact is not present in the published release",
			ErrDesktopUpdateNotFound,
		)
	}

	objectKey := s.artifactKey(release, filename)
	if _, err := s.storage.HeadObject(ctx, objectKey); err != nil {
		return "", fmt.Errorf("%w: %v", ErrDesktopUpdateNotFound, err)
	}
	downloadURL, err := s.storage.GetDownloadURL(
		ctx,
		objectKey,
		method,
		s.downloadExpiry,
	)
	if err != nil {
		return "", fmt.Errorf("create artifact download URL: %w", err)
	}
	return downloadURL, nil
}

func normalizeDesktopUpdateRelease(
	release DesktopUpdateRelease,
) (DesktopUpdateRelease, error) {
	channel, platform, err := normalizeChannelAndPlatform(
		release.Channel,
		release.Platform,
	)
	if err != nil {
		return DesktopUpdateRelease{}, err
	}
	release.Channel = channel
	release.Platform = platform
	release.Version = strings.TrimSpace(release.Version)
	release.PrimaryArtifact = strings.TrimSpace(release.PrimaryArtifact)
	release.ReleaseNotes = strings.TrimSpace(release.ReleaseNotes)

	if !desktopUpdateVersionPattern.MatchString(release.Version) {
		return DesktopUpdateRelease{}, fmt.Errorf(
			"%w: version must use semantic version syntax",
			ErrInvalidDesktopUpdate,
		)
	}
	if release.ReleaseDate.IsZero() {
		release.ReleaseDate = time.Now().UTC()
	} else {
		release.ReleaseDate = release.ReleaseDate.UTC()
	}
	if len(release.Artifacts) == 0 || len(release.Artifacts) > 12 {
		return DesktopUpdateRelease{}, fmt.Errorf(
			"%w: release must contain between 1 and 12 artifacts",
			ErrInvalidDesktopUpdate,
		)
	}

	seenNames := make(map[string]bool)
	primaryFound := false
	metadataArtifactCount := 0
	for i := range release.Artifacts {
		artifact := &release.Artifacts[i]
		artifact.Name = strings.TrimSpace(artifact.Name)
		artifact.ContentType = strings.TrimSpace(artifact.ContentType)
		if !desktopUpdateFilePattern.MatchString(artifact.Name) ||
			strings.ContainsAny(artifact.Name, `/\`) {
			return DesktopUpdateRelease{}, fmt.Errorf(
				"%w: invalid artifact filename %q",
				ErrInvalidDesktopUpdate,
				artifact.Name,
			)
		}
		if seenNames[artifact.Name] {
			return DesktopUpdateRelease{}, fmt.Errorf(
				"%w: duplicate artifact %q",
				ErrInvalidDesktopUpdate,
				artifact.Name,
			)
		}
		seenNames[artifact.Name] = true

		if artifact.Size <= 0 || artifact.Size > desktopUpdateMaxArtifactSize {
			return DesktopUpdateRelease{}, fmt.Errorf(
				"%w: invalid size for artifact %s",
				ErrInvalidDesktopUpdate,
				artifact.Name,
			)
		}
		if artifact.ContentType == "" {
			artifact.ContentType = "application/octet-stream"
		}
		if err := validateBase64Digest(artifact.SHA512, 64); err != nil {
			return DesktopUpdateRelease{}, fmt.Errorf(
				"%w: invalid SHA-512 for artifact %s",
				ErrInvalidDesktopUpdate,
				artifact.Name,
			)
		}
		if err := validateBase64Digest(artifact.MD5, 16); err != nil {
			return DesktopUpdateRelease{}, fmt.Errorf(
				"%w: invalid MD5 for artifact %s",
				ErrInvalidDesktopUpdate,
				artifact.Name,
			)
		}
		if artifact.IncludeInMetadata {
			metadataArtifactCount++
		}
		if artifact.Name == release.PrimaryArtifact {
			primaryFound = true
			if !artifact.IncludeInMetadata {
				return DesktopUpdateRelease{}, fmt.Errorf(
					"%w: primary artifact must be included in updater metadata",
					ErrInvalidDesktopUpdate,
				)
			}
		}
		artifact.DownloadPath = ""
	}

	if !primaryFound || metadataArtifactCount == 0 {
		return DesktopUpdateRelease{}, fmt.Errorf(
			"%w: primary artifact is missing",
			ErrInvalidDesktopUpdate,
		)
	}
	return release, nil
}

func normalizeChannelAndPlatform(channel, platform string) (string, string, error) {
	channel = strings.ToLower(strings.TrimSpace(channel))
	if channel != "stable" && channel != "beta" {
		return "", "", fmt.Errorf(
			"%w: channel must be stable or beta",
			ErrInvalidDesktopUpdate,
		)
	}

	platform = strings.ToLower(strings.TrimSpace(platform))
	if platform == "darwin" {
		platform = "mac"
	}
	if platform == "win32" {
		platform = "windows"
	}
	if platform != "mac" && platform != "windows" && platform != "linux" {
		return "", "", fmt.Errorf(
			"%w: unsupported platform",
			ErrInvalidDesktopUpdate,
		)
	}
	return channel, platform, nil
}

func validateBase64Digest(value string, expectedLength int) error {
	decoded, err := base64.StdEncoding.DecodeString(value)
	if err != nil || len(decoded) != expectedLength {
		return errors.New("invalid digest")
	}
	return nil
}

func desktopUpdateSortTime(release DesktopUpdateRelease) time.Time {
	if release.PublishedAt != nil {
		return release.PublishedAt.UTC()
	}
	return release.ReleaseDate.UTC()
}

func compareDesktopUpdateVersions(left, right string) int {
	leftCore := strings.SplitN(left, "-", 2)[0]
	rightCore := strings.SplitN(right, "-", 2)[0]
	leftParts := strings.Split(leftCore, ".")
	rightParts := strings.Split(rightCore, ".")
	for i := 0; i < 3; i++ {
		leftValue, _ := strconv.Atoi(leftParts[i])
		rightValue, _ := strconv.Atoi(rightParts[i])
		if leftValue > rightValue {
			return 1
		}
		if leftValue < rightValue {
			return -1
		}
	}
	if left == right {
		return 0
	}
	if !strings.Contains(left, "-") {
		return 1
	}
	if !strings.Contains(right, "-") {
		return -1
	}
	return strings.Compare(left, right)
}

func platformForMetadataName(name string) (string, error) {
	switch name {
	case "latest-mac.yml":
		return "mac", nil
	case "latest.yml":
		return "windows", nil
	case "latest-linux.yml":
		return "linux", nil
	default:
		return "", fmt.Errorf(
			"%w: unsupported updater metadata name",
			ErrInvalidDesktopUpdate,
		)
	}
}

func metadataNameForPlatform(platform string) string {
	switch platform {
	case "mac":
		return "latest-mac.yml"
	case "windows":
		return "latest.yml"
	default:
		return "latest-linux.yml"
	}
}

func (s *DesktopUpdateService) artifactKey(
	release DesktopUpdateRelease,
	filename string,
) string {
	return strings.Join([]string{
		s.prefix,
		release.Channel,
		"releases",
		release.Version,
		release.Platform,
		filename,
	}, "/")
}

func (s *DesktopUpdateService) artifactDownloadPath(
	release DesktopUpdateRelease,
	filename string,
) string {
	return strings.Join([]string{
		"releases",
		url.PathEscape(release.Version),
		url.PathEscape(release.Platform),
		url.PathEscape(filename),
	}, "/")
}

func (s *DesktopUpdateService) releaseManifestKey(
	release DesktopUpdateRelease,
) string {
	return strings.Join([]string{
		s.prefix,
		release.Channel,
		"releases",
		release.Version,
		release.Platform,
		"release.json",
	}, "/")
}

func (s *DesktopUpdateService) latestMetadataKey(
	channel, platform string,
) string {
	return strings.Join([]string{
		s.prefix,
		channel,
		metadataNameForPlatform(platform),
	}, "/")
}

func (s *DesktopUpdateService) latestJSONKey(channel, platform string) string {
	return strings.Join([]string{
		s.prefix,
		channel,
		"latest-" + platform + ".json",
	}, "/")
}

func (s *DesktopUpdateService) releaseIndexKey(channel, platform string) string {
	return strings.Join([]string{
		s.prefix,
		channel,
		"index-" + platform + ".json",
	}, "/")
}

func (s *DesktopUpdateService) releaseIndexCacheKey(
	channel, platform string,
) string {
	return strings.Join([]string{
		"desktop_updates",
		"index",
		s.prefix,
		channel,
		platform,
	}, ":")
}

func buildDesktopUpdateYAML(release DesktopUpdateRelease) ([]byte, error) {
	metadataArtifacts := make([]DesktopUpdateArtifact, 0)
	for _, artifact := range release.Artifacts {
		if artifact.IncludeInMetadata {
			metadataArtifacts = append(metadataArtifacts, artifact)
		}
	}
	sort.SliceStable(metadataArtifacts, func(i, j int) bool {
		return metadataArtifacts[i].Name == release.PrimaryArtifact
	})
	if len(metadataArtifacts) == 0 ||
		metadataArtifacts[0].Name != release.PrimaryArtifact {
		return nil, fmt.Errorf(
			"%w: primary artifact metadata is unavailable",
			ErrInvalidDesktopUpdate,
		)
	}

	var builder strings.Builder
	fmt.Fprintf(&builder, "version: %s\n", release.Version)
	builder.WriteString("files:\n")
	for _, artifact := range metadataArtifacts {
		fmt.Fprintf(
			&builder,
			"  - url: %s\n    sha512: %s\n    size: %d\n",
			strconv.Quote(artifact.DownloadPath),
			artifact.SHA512,
			artifact.Size,
		)
	}
	primary := metadataArtifacts[0]
	fmt.Fprintf(&builder, "path: %s\n", strconv.Quote(primary.DownloadPath))
	fmt.Fprintf(&builder, "sha512: %s\n", primary.SHA512)
	fmt.Fprintf(
		&builder,
		"releaseDate: %s\n",
		strconv.Quote(release.ReleaseDate.Format(time.RFC3339)),
	)
	if release.ReleaseNotes != "" {
		fmt.Fprintf(
			&builder,
			"releaseNotes: %s\n",
			strconv.Quote(release.ReleaseNotes),
		)
	}
	return []byte(builder.String()), nil
}
