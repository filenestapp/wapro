package services

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"
)

// S3StorageService handles file uploads to S3-compatible storage
type S3StorageService struct {
	client     *s3.Client
	bucketName string
	region     string
	endpoint   string
	publicURL  string
}

// S3Config holds S3 configuration
type S3Config struct {
	AccessKeyID     string
	SecretAccessKey string
	Region          string
	Endpoint        string
	BucketName      string
	PublicURL       string
}

// NewS3StorageService creates a new S3 storage service
func NewS3StorageService(cfg S3Config) (*S3StorageService, error) {
	awsConfig, err := config.LoadDefaultConfig(context.TODO(),
		config.WithRegion(cfg.Region),
		config.WithCredentialsProvider(credentials.NewStaticCredentialsProvider(
			cfg.AccessKeyID,
			cfg.SecretAccessKey,
			"",
		)),
	)
	if err != nil {
		return nil, fmt.Errorf("unable to load AWS SDK config: %w", err)
	}

	// Create S3 client with custom endpoint for S3-compatible services
	client := s3.NewFromConfig(awsConfig, func(o *s3.Options) {
		if cfg.Endpoint != "" {
			o.BaseEndpoint = aws.String(cfg.Endpoint)
		}
		o.UsePathStyle = true // Important for S3-compatible services
	})

	return &S3StorageService{
		client:     client,
		bucketName: cfg.BucketName,
		region:     cfg.Region,
		endpoint:   cfg.Endpoint,
		publicURL:  cfg.PublicURL,
	}, nil
}

// UploadFileResponse represents the upload result
type UploadFileResponse struct {
	FileKey  string `json:"fileKey"`
	FileName string `json:"fileName"`
	FileURL  string `json:"fileUrl"`
	FileSize int64  `json:"fileSize"`
}

// PresignedUpload describes a direct object upload request.
type PresignedUpload struct {
	URL       string            `json:"url"`
	Headers   map[string]string `json:"headers"`
	ExpiresAt time.Time         `json:"expiresAt"`
}

// StoredObject describes object metadata needed for release validation.
type StoredObject struct {
	Key         string
	Size        int64
	ETag        string
	ContentType string
}

// ListObjectKeys returns object keys under a prefix, up to the requested limit.
func (s *S3StorageService) ListObjectKeys(
	ctx context.Context,
	prefix string,
	limit int,
) ([]string, error) {
	if limit <= 0 {
		return []string{}, nil
	}

	keys := make([]string, 0, limit)
	paginator := s3.NewListObjectsV2Paginator(
		s.client,
		&s3.ListObjectsV2Input{
			Bucket: aws.String(s.bucketName),
			Prefix: aws.String(prefix),
		},
	)
	for paginator.HasMorePages() && len(keys) < limit {
		page, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, fmt.Errorf("failed to list objects in S3: %w", err)
		}
		for _, object := range page.Contents {
			key := aws.ToString(object.Key)
			if key == "" {
				continue
			}
			keys = append(keys, key)
			if len(keys) == limit {
				break
			}
		}
	}
	return keys, nil
}

// UploadFile uploads a file to S3 storage
func (s *S3StorageService) UploadFile(ctx context.Context, file *multipart.FileHeader, folder string) (*UploadFileResponse, error) {
	// Open the uploaded file
	src, err := file.Open()
	if err != nil {
		return nil, fmt.Errorf("failed to open file: %w", err)
	}
	defer src.Close()

	// Generate unique file key without duplicating extension
	fileName := filepath.Base(file.Filename)
	if fileName == "." || fileName == "/" || fileName == "" {
		fileName = "upload"
	}
	cleanFolder := strings.Trim(folder, "/")
	if cleanFolder == "" {
		cleanFolder = "uploads"
	}
	fileKey := fmt.Sprintf("%s/%s-%s", cleanFolder, uuid.NewString()[:8], fileName)

	// Get file content type
	contentType := file.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/octet-stream"
	}

	// Upload to S3
	_, err = s.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(s.bucketName),
		Key:         aws.String(fileKey),
		Body:        src,
		ContentType: aws.String(contentType),
	})
	if err != nil {
		return nil, fmt.Errorf("failed to upload file to S3: %w", err)
	}

	// Generate file URL
	fileURL := s.GetFileURL(fileKey)

	return &UploadFileResponse{
		FileKey:  fileKey,
		FileName: fileName,
		FileURL:  fileURL,
		FileSize: file.Size,
	}, nil
}

// UploadFileStream uploads a file from a reader stream
func (s *S3StorageService) UploadFileStream(ctx context.Context, reader io.Reader, fileKey string, contentType string) error {
	if contentType == "" {
		contentType = "application/octet-stream"
	}

	_, err := s.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(s.bucketName),
		Key:         aws.String(fileKey),
		Body:        reader,
		ContentType: aws.String(contentType),
	})
	if err != nil {
		return fmt.Errorf("failed to upload file to S3: %w", err)
	}

	return nil
}

// UploadBytes uploads a small generated object with explicit cache metadata.
func (s *S3StorageService) UploadBytes(ctx context.Context, data []byte, fileKey, contentType, cacheControl string) error {
	if contentType == "" {
		contentType = "application/octet-stream"
	}

	input := &s3.PutObjectInput{
		Bucket:        aws.String(s.bucketName),
		Key:           aws.String(fileKey),
		Body:          bytes.NewReader(data),
		ContentLength: aws.Int64(int64(len(data))),
		ContentType:   aws.String(contentType),
	}
	if cacheControl != "" {
		input.CacheControl = aws.String(cacheControl)
	}

	if _, err := s.client.PutObject(ctx, input); err != nil {
		return fmt.Errorf("failed to upload object to S3: %w", err)
	}
	return nil
}

// ReadObject reads a bounded object into memory.
func (s *S3StorageService) ReadObject(ctx context.Context, fileKey string, maxSize int64) ([]byte, *StoredObject, error) {
	result, err := s.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucketName),
		Key:    aws.String(fileKey),
	})
	if err != nil {
		return nil, nil, fmt.Errorf("failed to read object from S3: %w", err)
	}
	defer result.Body.Close()

	if result.ContentLength != nil && *result.ContentLength > maxSize {
		return nil, nil, fmt.Errorf("object exceeds the maximum size of %d bytes", maxSize)
	}

	data, err := io.ReadAll(io.LimitReader(result.Body, maxSize+1))
	if err != nil {
		return nil, nil, fmt.Errorf("failed to read object body: %w", err)
	}
	if int64(len(data)) > maxSize {
		return nil, nil, fmt.Errorf("object exceeds the maximum size of %d bytes", maxSize)
	}

	return data, &StoredObject{
		Key:         fileKey,
		Size:        int64(len(data)),
		ETag:        aws.ToString(result.ETag),
		ContentType: aws.ToString(result.ContentType),
	}, nil
}

// HeadObject retrieves object metadata without downloading the body.
func (s *S3StorageService) HeadObject(ctx context.Context, fileKey string) (*StoredObject, error) {
	result, err := s.client.HeadObject(ctx, &s3.HeadObjectInput{
		Bucket: aws.String(s.bucketName),
		Key:    aws.String(fileKey),
	})
	if err != nil {
		return nil, fmt.Errorf("failed to inspect object in S3: %w", err)
	}

	return &StoredObject{
		Key:         fileKey,
		Size:        aws.ToInt64(result.ContentLength),
		ETag:        aws.ToString(result.ETag),
		ContentType: aws.ToString(result.ContentType),
	}, nil
}

// GetPresignedUploadURL generates a temporary direct PUT URL.
func (s *S3StorageService) GetPresignedUploadURL(
	ctx context.Context,
	fileKey, contentType, contentMD5, cacheControl string,
	contentLength int64,
	expiration time.Duration,
) (*PresignedUpload, error) {
	input := &s3.PutObjectInput{
		Bucket:        aws.String(s.bucketName),
		Key:           aws.String(fileKey),
		ContentLength: aws.Int64(contentLength),
		ContentType:   aws.String(contentType),
		ContentMD5:    aws.String(contentMD5),
	}
	if cacheControl != "" {
		input.CacheControl = aws.String(cacheControl)
	}

	request, err := s3.NewPresignClient(s.client).PresignPutObject(
		ctx,
		input,
		func(opts *s3.PresignOptions) {
			opts.Expires = expiration
		},
	)
	if err != nil {
		return nil, fmt.Errorf("failed to generate presigned upload URL: %w", err)
	}

	headers := make(map[string]string)
	for name, values := range request.SignedHeader {
		if strings.EqualFold(name, "host") || len(values) == 0 {
			continue
		}
		headers[http.CanonicalHeaderKey(name)] = values[0]
	}

	return &PresignedUpload{
		URL:       request.URL,
		Headers:   headers,
		ExpiresAt: time.Now().UTC().Add(expiration),
	}, nil
}

// DeleteFile deletes a file from S3 storage
func (s *S3StorageService) DeleteFile(ctx context.Context, fileKey string) error {
	_, err := s.client.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(s.bucketName),
		Key:    aws.String(fileKey),
	})
	if err != nil {
		return fmt.Errorf("failed to delete file from S3: %w", err)
	}

	return nil
}

// GetFileURL generates the public URL for a file
func (s *S3StorageService) GetFileURL(fileKey string) string {
	if s.publicURL != "" {
		if publicURL, err := url.Parse(strings.TrimRight(s.publicURL, "/")); err == nil {
			publicURL.Path = strings.TrimRight(publicURL.Path, "/") + "/" + fileKey
			return publicURL.String()
		}
	}

	if s.endpoint != "" {
		return fmt.Sprintf("%s/%s/%s", s.endpoint, s.bucketName, fileKey)
	}
	return fmt.Sprintf("https://%s.s3.%s.amazonaws.com/%s", s.bucketName, s.region, fileKey)
}

// GetDownloadURL returns a public URL when configured and otherwise signs a GET URL.
func (s *S3StorageService) GetDownloadURL(ctx context.Context, fileKey, method string, expiration time.Duration) (string, error) {
	if s.publicURL != "" {
		return s.GetFileURL(fileKey), nil
	}
	if method == http.MethodHead {
		request, err := s3.NewPresignClient(s.client).PresignHeadObject(
			ctx,
			&s3.HeadObjectInput{
				Bucket: aws.String(s.bucketName),
				Key:    aws.String(fileKey),
			},
			func(opts *s3.PresignOptions) {
				opts.Expires = expiration
			},
		)
		if err != nil {
			return "", fmt.Errorf("failed to generate presigned HEAD URL: %w", err)
		}
		return request.URL, nil
	}
	return s.GetPresignedURL(ctx, fileKey, expiration)
}

// GetPresignedURL generates a presigned URL for temporary access
func (s *S3StorageService) GetPresignedURL(ctx context.Context, fileKey string, expiration time.Duration) (string, error) {
	presignClient := s3.NewPresignClient(s.client)

	request, err := presignClient.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucketName),
		Key:    aws.String(fileKey),
	}, func(opts *s3.PresignOptions) {
		opts.Expires = expiration
	})
	if err != nil {
		return "", fmt.Errorf("failed to generate presigned URL: %w", err)
	}

	return request.URL, nil
}
