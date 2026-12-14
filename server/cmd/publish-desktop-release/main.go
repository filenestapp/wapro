package main

import (
	"context"
	"crypto/md5"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/joho/godotenv"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type updaterMetadata struct {
	Version     string                `json:"version"`
	Files       []updaterMetadataFile `json:"files"`
	Path        string                `json:"path"`
	ReleaseDate string                `json:"releaseDate"`
}

type updaterMetadataFile struct {
	URL string `json:"url"`
}

func main() {
	var releaseDirectory string
	var platform string
	var channel string
	var releaseNotes string
	flag.StringVar(&releaseDirectory, "release-dir", "", "Directory containing electron-builder update artifacts")
	flag.StringVar(&platform, "platform", "windows", "Release platform: mac, windows, or linux")
	flag.StringVar(&channel, "channel", "stable", "Release channel: stable or beta")
	flag.StringVar(&releaseNotes, "notes", "", "Release notes shown by the desktop updater")
	flag.Parse()

	if err := run(releaseDirectory, platform, channel, releaseNotes); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(releaseDirectory, platform, channel, releaseNotes string) error {
	if strings.TrimSpace(releaseDirectory) == "" {
		return errors.New("--release-dir is required")
	}
	absoluteReleaseDirectory, err := filepath.Abs(releaseDirectory)
	if err != nil {
		return fmt.Errorf("resolve release directory: %w", err)
	}

	_ = godotenv.Load(".env")

	storage, err := services.NewS3StorageService(services.S3Config{
		AccessKeyID:     requireEnvironment("S3_ACCESS_KEY_ID"),
		SecretAccessKey: requireEnvironment("S3_SECRET_ACCESS_KEY"),
		Region:          environmentOrDefault("S3_REGION", "auto"),
		Endpoint:        requireEnvironment("S3_ENDPOINT"),
		BucketName:      requireEnvironment("S3_BUCKET_NAME"),
		PublicURL:       strings.TrimSpace(os.Getenv("S3_PUBLIC_URL")),
	})
	if err != nil {
		return fmt.Errorf("configure R2 storage: %w", err)
	}

	metadataName, err := metadataFilename(platform)
	if err != nil {
		return err
	}
	metadata, err := readUpdaterMetadata(
		filepath.Join(absoluteReleaseDirectory, metadataName),
	)
	if err != nil {
		return err
	}

	release, files, err := buildRelease(
		absoluteReleaseDirectory,
		platform,
		channel,
		releaseNotes,
		metadata,
	)
	if err != nil {
		return err
	}

	updateService := services.NewDesktopUpdateService(
		storage,
		environmentOrDefault("DESKTOP_UPDATE_R2_PREFIX", "desktop-updates"),
		time.Hour,
		time.Hour,
	)
	ctx := context.Background()
	prepared, err := updateService.PrepareRelease(ctx, release)
	if err != nil {
		return fmt.Errorf("prepare R2 release: %w", err)
	}

	for _, upload := range prepared.Uploads {
		filePath, found := files[upload.Name]
		if !found {
			return fmt.Errorf("prepared upload has no local file: %s", upload.Name)
		}
		if err := uploadFile(ctx, upload, filePath); err != nil {
			return err
		}
		fmt.Printf("Uploaded %s to R2.\n", upload.Name)
	}

	published, err := updateService.PublishRelease(ctx, prepared.Release)
	if err != nil {
		return fmt.Errorf("publish R2 release metadata: %w", err)
	}
	fmt.Printf(
		"Published WA Pro %s for %s to the %s channel.\n",
		published.Version,
		published.Platform,
		published.Channel,
	)
	return nil
}

func readUpdaterMetadata(filePath string) (updaterMetadata, error) {
	data, err := os.ReadFile(filePath)
	if err != nil {
		return updaterMetadata{}, fmt.Errorf("read updater metadata: %w", err)
	}

	var metadata updaterMetadata
	if err := parseSimpleYAML(data, &metadata); err != nil {
		return updaterMetadata{}, fmt.Errorf("parse updater metadata: %w", err)
	}
	if metadata.Version == "" || metadata.Path == "" || len(metadata.Files) == 0 {
		return updaterMetadata{}, errors.New("updater metadata is incomplete")
	}
	return metadata, nil
}

func parseSimpleYAML(data []byte, target *updaterMetadata) error {
	var document map[string]any
	if err := json.Unmarshal(data, &document); err == nil {
		encoded, encodeErr := json.Marshal(document)
		if encodeErr != nil {
			return encodeErr
		}
		return json.Unmarshal(encoded, target)
	}

	lines := strings.Split(string(data), "\n")
	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		switch {
		case strings.HasPrefix(line, "version:"):
			target.Version = trimYAMLScalar(strings.TrimPrefix(line, "version:"))
		case strings.HasPrefix(line, "- url:"):
			target.Files = append(target.Files, updaterMetadataFile{
				URL: trimYAMLScalar(strings.TrimPrefix(line, "- url:")),
			})
		case strings.HasPrefix(line, "path:"):
			target.Path = trimYAMLScalar(strings.TrimPrefix(line, "path:"))
		case strings.HasPrefix(line, "releaseDate:"):
			target.ReleaseDate = trimYAMLScalar(strings.TrimPrefix(line, "releaseDate:"))
		}
	}
	return nil
}

func trimYAMLScalar(value string) string {
	return strings.Trim(strings.TrimSpace(value), `"'`)
}

func buildRelease(
	releaseDirectory, platform, channel, releaseNotes string,
	metadata updaterMetadata,
) (services.DesktopUpdateRelease, map[string]string, error) {
	metadataNames := make(map[string]bool)
	for _, metadataFile := range metadata.Files {
		name, err := validateFilename(metadataFile.URL)
		if err != nil {
			return services.DesktopUpdateRelease{}, nil, err
		}
		metadataNames[name] = true
	}
	primaryArtifact, err := validateFilename(metadata.Path)
	if err != nil {
		return services.DesktopUpdateRelease{}, nil, err
	}
	if !metadataNames[primaryArtifact] {
		return services.DesktopUpdateRelease{}, nil, errors.New("primary artifact is missing from metadata files")
	}

	allNames := make(map[string]bool)
	for name := range metadataNames {
		allNames[name] = true
		blockmapName := name + ".blockmap"
		if _, err := os.Stat(filepath.Join(releaseDirectory, blockmapName)); err == nil {
			allNames[blockmapName] = true
		}
	}

	artifacts := make([]services.DesktopUpdateArtifact, 0, len(allNames))
	files := make(map[string]string, len(allNames))
	for name := range allNames {
		filePath := filepath.Join(releaseDirectory, name)
		artifact, err := inspectArtifact(filePath, name, metadataNames[name])
		if err != nil {
			return services.DesktopUpdateRelease{}, nil, err
		}
		artifacts = append(artifacts, artifact)
		files[name] = filePath
	}

	releaseDate := time.Now().UTC()
	if metadata.ReleaseDate != "" {
		parsed, err := time.Parse(time.RFC3339, metadata.ReleaseDate)
		if err != nil {
			return services.DesktopUpdateRelease{}, nil, fmt.Errorf("parse release date: %w", err)
		}
		releaseDate = parsed
	}

	return services.DesktopUpdateRelease{
		Channel:         channel,
		Version:         metadata.Version,
		Platform:        platform,
		ReleaseDate:     releaseDate,
		PrimaryArtifact: primaryArtifact,
		ReleaseNotes:    releaseNotes,
		Artifacts:       artifacts,
	}, files, nil
}

func inspectArtifact(
	filePath, name string,
	includeInMetadata bool,
) (services.DesktopUpdateArtifact, error) {
	file, err := os.Open(filePath)
	if err != nil {
		return services.DesktopUpdateArtifact{}, fmt.Errorf("open artifact %s: %w", name, err)
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		return services.DesktopUpdateArtifact{}, fmt.Errorf("inspect artifact %s: %w", name, err)
	}
	sha512Digest := sha512.New()
	md5Digest := md5.New()
	if _, err := io.Copy(io.MultiWriter(sha512Digest, md5Digest), file); err != nil {
		return services.DesktopUpdateArtifact{}, fmt.Errorf("hash artifact %s: %w", name, err)
	}

	return services.DesktopUpdateArtifact{
		Name:              name,
		Size:              info.Size(),
		SHA512:            base64.StdEncoding.EncodeToString(sha512Digest.Sum(nil)),
		MD5:               base64.StdEncoding.EncodeToString(md5Digest.Sum(nil)),
		ContentType:       contentTypeForFilename(name),
		IncludeInMetadata: includeInMetadata,
	}, nil
}

func uploadFile(
	ctx context.Context,
	upload services.DesktopUpdateUpload,
	filePath string,
) error {
	file, err := os.Open(filePath)
	if err != nil {
		return fmt.Errorf("open upload %s: %w", upload.Name, err)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return fmt.Errorf("inspect upload %s: %w", upload.Name, err)
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodPut, upload.URL, file)
	if err != nil {
		return fmt.Errorf("create upload request for %s: %w", upload.Name, err)
	}
	request.ContentLength = info.Size()
	for name, value := range upload.Headers {
		request.Header.Set(name, value)
	}

	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return fmt.Errorf("upload %s to R2: %w", upload.Name, err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(response.Body, 500))
		return fmt.Errorf(
			"upload %s to R2 failed: %s %s",
			upload.Name,
			response.Status,
			strings.TrimSpace(string(body)),
		)
	}
	return nil
}

func validateFilename(rawName string) (string, error) {
	name := strings.TrimSpace(rawName)
	if name == "" || filepath.Base(name) != name || strings.ContainsAny(name, `/\`) {
		return "", fmt.Errorf("unsafe artifact filename: %q", rawName)
	}
	return name, nil
}

func metadataFilename(platform string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(platform)) {
	case "mac":
		return "latest-mac.yml", nil
	case "windows":
		return "latest.yml", nil
	case "linux":
		return "latest-linux.yml", nil
	default:
		return "", fmt.Errorf("unsupported platform: %s", platform)
	}
}

func contentTypeForFilename(name string) string {
	switch {
	case strings.HasSuffix(name, ".exe"):
		return "application/vnd.microsoft.portable-executable"
	case strings.HasSuffix(name, ".dmg"):
		return "application/x-apple-diskimage"
	case strings.HasSuffix(name, ".zip"):
		return "application/zip"
	default:
		return "application/octet-stream"
	}
}

func requireEnvironment(name string) string {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		fmt.Fprintf(os.Stderr, "%s is required\n", name)
		os.Exit(1)
	}
	return value
}

func environmentOrDefault(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}
