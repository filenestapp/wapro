package services

import (
	"context"
	"crypto/md5"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"sort"
	"strings"
	"testing"
	"time"
)

type fakeDesktopUpdateObject struct {
	data         []byte
	size         int64
	etag         string
	contentType  string
	cacheControl string
}

type fakeDesktopUpdateStorage struct {
	objects map[string]fakeDesktopUpdateObject
}

type fakeDesktopUpdateIndexCache struct {
	values map[string][]byte
	gets   int
	sets   int
}

func newFakeDesktopUpdateStorage() *fakeDesktopUpdateStorage {
	return &fakeDesktopUpdateStorage{
		objects: make(map[string]fakeDesktopUpdateObject),
	}
}

func newFakeDesktopUpdateIndexCache() *fakeDesktopUpdateIndexCache {
	return &fakeDesktopUpdateIndexCache{
		values: make(map[string][]byte),
	}
}

func (c *fakeDesktopUpdateIndexCache) Get(
	_ context.Context,
	key string,
) ([]byte, error) {
	c.gets++
	value, exists := c.values[key]
	if !exists {
		return nil, errors.New("cache miss")
	}
	return append([]byte(nil), value...), nil
}

func (c *fakeDesktopUpdateIndexCache) Set(
	_ context.Context,
	key string,
	value []byte,
) error {
	c.sets++
	c.values[key] = append([]byte(nil), value...)
	return nil
}

func (s *fakeDesktopUpdateStorage) GetPresignedUploadURL(
	_ context.Context,
	fileKey, contentType, contentMD5, cacheControl string,
	contentLength int64,
	expiration time.Duration,
) (*PresignedUpload, error) {
	return &PresignedUpload{
		URL: "https://r2.example.test/" + fileKey,
		Headers: map[string]string{
			"Content-Type":  contentType,
			"Content-Md5":   contentMD5,
			"Cache-Control": cacheControl,
		},
		ExpiresAt: time.Now().Add(expiration),
	}, nil
}

func (s *fakeDesktopUpdateStorage) HeadObject(
	_ context.Context,
	fileKey string,
) (*StoredObject, error) {
	object, exists := s.objects[fileKey]
	if !exists {
		return nil, errors.New("not found")
	}
	return &StoredObject{
		Key:         fileKey,
		Size:        object.size,
		ETag:        object.etag,
		ContentType: object.contentType,
	}, nil
}

func (s *fakeDesktopUpdateStorage) UploadBytes(
	_ context.Context,
	data []byte,
	fileKey, contentType, cacheControl string,
) error {
	digest := md5.Sum(data)
	s.objects[fileKey] = fakeDesktopUpdateObject{
		data:         append([]byte(nil), data...),
		size:         int64(len(data)),
		etag:         hex.EncodeToString(digest[:]),
		contentType:  contentType,
		cacheControl: cacheControl,
	}
	return nil
}

func (s *fakeDesktopUpdateStorage) ReadObject(
	_ context.Context,
	fileKey string,
	maxSize int64,
) ([]byte, *StoredObject, error) {
	object, exists := s.objects[fileKey]
	if !exists {
		return nil, nil, errors.New("not found")
	}
	if object.size > maxSize {
		return nil, nil, errors.New("too large")
	}
	return append([]byte(nil), object.data...), &StoredObject{
		Key:         fileKey,
		Size:        object.size,
		ETag:        object.etag,
		ContentType: object.contentType,
	}, nil
}

func (s *fakeDesktopUpdateStorage) ListObjectKeys(
	_ context.Context,
	prefix string,
	limit int,
) ([]string, error) {
	keys := make([]string, 0)
	for key := range s.objects {
		if strings.HasPrefix(key, prefix) {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	if len(keys) > limit {
		keys = keys[:limit]
	}
	return keys, nil
}

func (s *fakeDesktopUpdateStorage) GetDownloadURL(
	_ context.Context,
	fileKey string,
	_ string,
	_ time.Duration,
) (string, error) {
	return "https://downloads.example.test/" + fileKey, nil
}

func TestDesktopUpdateReleaseLifecycle(t *testing.T) {
	ctx := context.Background()
	storage := newFakeDesktopUpdateStorage()
	service := NewDesktopUpdateService(
		storage,
		"desktop-updates",
		time.Hour,
		time.Hour,
	)
	release := desktopUpdateTestRelease()

	prepared, err := service.PrepareRelease(ctx, release)
	if err != nil {
		t.Fatalf("prepare release: %v", err)
	}
	if len(prepared.Uploads) != 3 {
		t.Fatalf("expected 3 uploads, got %d", len(prepared.Uploads))
	}
	if !strings.Contains(
		prepared.Uploads[0].ObjectKey,
		"desktop-updates/stable/releases/1.2.3/mac/",
	) {
		t.Fatalf("unexpected object key: %s", prepared.Uploads[0].ObjectKey)
	}

	for _, artifact := range prepared.Release.Artifacts {
		digest, err := base64.StdEncoding.DecodeString(artifact.MD5)
		if err != nil {
			t.Fatalf("decode MD5: %v", err)
		}
		key := service.artifactKey(prepared.Release, artifact.Name)
		storage.objects[key] = fakeDesktopUpdateObject{
			size:        artifact.Size,
			etag:        hex.EncodeToString(digest),
			contentType: artifact.ContentType,
		}
	}

	published, err := service.PublishRelease(ctx, prepared.Release)
	if err != nil {
		t.Fatalf("publish release: %v", err)
	}
	if published.PublishedAt == nil {
		t.Fatal("expected published timestamp")
	}

	metadata, _, err := service.GetUpdaterMetadata(
		ctx,
		"stable",
		"latest-mac.yml",
	)
	if err != nil {
		t.Fatalf("get updater metadata: %v", err)
	}
	metadataText := string(metadata)
	for _, expected := range []string{
		"version: 1.2.3",
		`path: "releases/1.2.3/mac/WA%20Pro-1.2.3-mac-arm64.zip"`,
		"sha512:",
		"releaseDate:",
	} {
		if !strings.Contains(metadataText, expected) {
			t.Fatalf("metadata missing %q:\n%s", expected, metadataText)
		}
	}
	if strings.Contains(metadataText, ".blockmap") {
		t.Fatalf("blockmaps must not appear in latest metadata:\n%s", metadataText)
	}

	latest, err := service.GetLatestRelease(ctx, "stable", "mac")
	if err != nil {
		t.Fatalf("get latest release: %v", err)
	}
	if !strings.Contains(string(latest), `"version": "1.2.3"`) {
		t.Fatalf("unexpected latest release JSON: %s", latest)
	}

	releases, err := service.ListReleases(ctx, "stable", "mac", 20)
	if err != nil {
		t.Fatalf("list releases: %v", err)
	}
	if len(releases.Releases) != 1 ||
		releases.Releases[0].Version != "1.2.3" {
		t.Fatalf("unexpected release list: %+v", releases.Releases)
	}

	downloadURL, err := service.GetArtifactDownloadURL(
		ctx,
		"stable",
		"1.2.3",
		"mac",
		"WA Pro-1.2.3-mac-arm64.zip.blockmap",
		"GET",
	)
	if err != nil {
		t.Fatalf("get artifact download URL: %v", err)
	}
	if !strings.HasPrefix(downloadURL, "https://downloads.example.test/") {
		t.Fatalf("unexpected download URL: %s", downloadURL)
	}
}

func TestDesktopUpdateArtifactRequiresPublishedManifest(t *testing.T) {
	ctx := context.Background()
	storage := newFakeDesktopUpdateStorage()
	service := NewDesktopUpdateService(
		storage,
		"desktop-updates",
		time.Hour,
		time.Hour,
	)
	storage.objects["desktop-updates/stable/releases/1.2.3/mac/WA Pro.zip"] =
		fakeDesktopUpdateObject{
			data: []byte("staged"),
			size: 6,
		}

	_, err := service.GetArtifactDownloadURL(
		ctx,
		"stable",
		"1.2.3",
		"mac",
		"WA Pro.zip",
		"GET",
	)
	if !errors.Is(err, ErrDesktopUpdateNotFound) {
		t.Fatalf("expected unpublished artifact to be unavailable, got %v", err)
	}
}

func TestDesktopUpdateReleaseIndexKeepsLatestThreeAndUsesCache(t *testing.T) {
	ctx := context.Background()
	storage := newFakeDesktopUpdateStorage()
	cache := newFakeDesktopUpdateIndexCache()
	service := NewDesktopUpdateService(
		storage,
		"desktop-updates",
		time.Hour,
		time.Hour,
		cache,
	)

	for index, version := range []string{"1.2.1", "1.2.2", "1.2.3", "1.2.4"} {
		release := desktopUpdateTestRelease()
		release.Version = version
		release.ReleaseDate = time.Date(
			2026,
			7,
			25+index,
			8,
			0,
			0,
			0,
			time.UTC,
		)
		release.PrimaryArtifact = strings.ReplaceAll(
			release.PrimaryArtifact,
			"1.2.3",
			version,
		)
		for artifactIndex := range release.Artifacts {
			release.Artifacts[artifactIndex].Name = strings.ReplaceAll(
				release.Artifacts[artifactIndex].Name,
				"1.2.3",
				version,
			)
		}

		prepared, err := service.PrepareRelease(ctx, release)
		if err != nil {
			t.Fatalf("prepare release %s: %v", version, err)
		}
		for _, artifact := range prepared.Release.Artifacts {
			digest, decodeErr := base64.StdEncoding.DecodeString(artifact.MD5)
			if decodeErr != nil {
				t.Fatalf("decode MD5 for %s: %v", version, decodeErr)
			}
			storage.objects[service.artifactKey(
				prepared.Release,
				artifact.Name,
			)] = fakeDesktopUpdateObject{
				size:        artifact.Size,
				etag:        hex.EncodeToString(digest),
				contentType: artifact.ContentType,
			}
		}
		if _, err := service.PublishRelease(ctx, prepared.Release); err != nil {
			t.Fatalf("publish release %s: %v", version, err)
		}
	}

	indexKey := service.releaseIndexKey("stable", "mac")
	indexObject, exists := storage.objects[indexKey]
	if !exists {
		t.Fatalf("expected generated index at %s", indexKey)
	}
	index, err := decodeDesktopUpdateReleaseIndex(
		indexObject.data,
		"stable",
		"mac",
	)
	if err != nil {
		t.Fatalf("decode generated index: %v", err)
	}
	expectedVersions := []string{"1.2.4", "1.2.3", "1.2.2"}
	if len(index.Releases) != len(expectedVersions) {
		t.Fatalf("expected three indexed releases, got %d", len(index.Releases))
	}
	for releaseIndex, expectedVersion := range expectedVersions {
		if index.Releases[releaseIndex].Version != expectedVersion {
			t.Fatalf(
				"release %d has version %s, expected %s",
				releaseIndex,
				index.Releases[releaseIndex].Version,
				expectedVersion,
			)
		}
	}
	if cache.sets != 4 {
		t.Fatalf("expected cache refresh after every publish, got %d", cache.sets)
	}

	storage.objects = make(map[string]fakeDesktopUpdateObject)
	releases, err := service.ListReleases(ctx, "stable", "mac", 2)
	if err != nil {
		t.Fatalf("list releases from Redis cache: %v", err)
	}
	if len(releases.Releases) != 2 ||
		releases.Releases[0].Version != "1.2.4" ||
		releases.Releases[1].Version != "1.2.3" {
		t.Fatalf("unexpected cached release list: %+v", releases.Releases)
	}
	if cache.gets == 0 {
		t.Fatal("expected the release list to read Redis cache")
	}
}

func TestDesktopUpdateRejectsUnsafeOrIncompleteReleases(t *testing.T) {
	service := NewDesktopUpdateService(
		newFakeDesktopUpdateStorage(),
		"",
		time.Hour,
		time.Hour,
	)

	unsafe := desktopUpdateTestRelease()
	unsafe.Artifacts[0].Name = "../release.zip"
	if _, err := service.PrepareRelease(
		context.Background(),
		unsafe,
	); !errors.Is(err, ErrInvalidDesktopUpdate) {
		t.Fatalf("expected invalid release error, got %v", err)
	}

	incomplete := desktopUpdateTestRelease()
	if _, err := service.PublishRelease(
		context.Background(),
		incomplete,
	); !errors.Is(err, ErrDesktopUpdateIncomplete) {
		t.Fatalf("expected incomplete release error, got %v", err)
	}
}

func desktopUpdateTestRelease() DesktopUpdateRelease {
	sha512Digest := base64.StdEncoding.EncodeToString(make([]byte, 64))
	md5Digest := base64.StdEncoding.EncodeToString(make([]byte, 16))
	return DesktopUpdateRelease{
		Channel:         "stable",
		Version:         "1.2.3",
		Platform:        "mac",
		ReleaseDate:     time.Date(2026, 7, 28, 8, 0, 0, 0, time.UTC),
		PrimaryArtifact: "WA Pro-1.2.3-mac-arm64.zip",
		Artifacts: []DesktopUpdateArtifact{
			{
				Name:              "WA Pro-1.2.3-mac-arm64.zip",
				Size:              100,
				SHA512:            sha512Digest,
				MD5:               md5Digest,
				ContentType:       "application/zip",
				IncludeInMetadata: true,
			},
			{
				Name:              "WA Pro-1.2.3-mac-arm64.dmg",
				Size:              120,
				SHA512:            sha512Digest,
				MD5:               md5Digest,
				ContentType:       "application/x-apple-diskimage",
				IncludeInMetadata: true,
			},
			{
				Name:        "WA Pro-1.2.3-mac-arm64.zip.blockmap",
				Size:        12,
				SHA512:      sha512Digest,
				MD5:         md5Digest,
				ContentType: "application/octet-stream",
			},
		},
	}
}
