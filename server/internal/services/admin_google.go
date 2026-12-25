package services

import (
	"context"
	"errors"
	"strings"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// ErrNoAdminAccess: the Google account is valid but belongs to no Admin Portal account that can
// sign in with Google.
var ErrNoAdminAccess = errors.New("google account has no admin portal access")

// AdminGoogleSignInRequest is the body of POST /admin/auth/google.
type AdminGoogleSignInRequest struct {
	IDToken string `json:"idToken" binding:"required"`
}

// AdminClient is the browser an admin session is issued to, as shown in the session list.
type AdminClient struct {
	IPAddress string
	UserAgent string
}

// SignInAdminWithGoogle issues an Admin Portal session for the existing workspace admin whose
// email the Google account proves. It never creates an account or a workspace. Platform super
// admins sign in with their password only.
func (s *AuthService) SignInAdminWithGoogle(ctx context.Context, req AdminGoogleSignInRequest, client AdminClient) (string, error) {
	if s.googleVerifier == nil || s.identityRepo == nil {
		return "", ErrGoogleNotConfigured
	}
	identity, err := s.googleVerifier.Verify(ctx, req.IDToken)
	if err != nil {
		return "", err
	}
	if err := validateEmailLength(identity.Email); err != nil {
		return "", err
	}
	// No session means that the account changed after it was read. The second try then answers for
	// its new state, for example that it is inactive.
	for range 2 {
		token, err := s.adminGoogleSession(ctx, identity, client)
		if err != nil || token != "" {
			return token, err
		}
	}
	return "", ErrGoogleAccountConflict
}

// adminGoogleSession checks the admin of a verified Google account and issues the session. It
// returns "" when the account changed in between.
func (s *AuthService) adminGoogleSession(ctx context.Context, identity *GoogleIdentity, client AdminClient) (string, error) {
	admins, err := s.identityRepo.FindAdminUsersByEmail(ctx, identity.Email)
	if err != nil {
		return "", err
	}
	var admin *models.AdminUser
	for _, a := range admins {
		// A username that looks like the address is no proof, only the email counts.
		if repositories.RecoverableAdmin(a, identity.Email) {
			admin = a
			break
		}
	}
	if admin == nil {
		return "", ErrNoAdminAccess
	}
	tenantID := *admin.TenantID
	tenant, err := s.tenantRepo.FindByID(ctx, tenantID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return "", err
	}
	if !admin.IsActive || tenant == nil || !tenant.IsActive {
		return "", ErrTenantInactive
	}

	grant := repositories.AdminSessionGrant{AdminUserID: admin.ID, TenantID: tenantID, Email: identity.Email}
	user, err := s.adminGoogleUser(ctx, identity, tenantID)
	if err != nil {
		return "", err
	}
	if user == nil {
		grant.AdminOnly = true
	} else {
		if !strings.EqualFold(user.Status, "active") {
			return "", ErrTenantInactive
		}
		grant.UserID, grant.Subject, grant.CredentialVersion = user.ID, identity.Subject, user.CredentialVersion
	}
	return s.guardedAdminSession(ctx, grant, client)
}

// adminGoogleUser returns the user of workspace tenantID that has the proven email, linked to the
// Google account by the same rules as SignInWithGoogle, or nil when the workspace has none.
func (s *AuthService) adminGoogleUser(ctx context.Context, identity *GoogleIdentity, tenantID uint) (*models.User, error) {
	linked, err := s.identityRepo.FindUserByGoogleSub(ctx, identity.Subject)
	if errors.Is(err, repositories.ErrLinkIdentityChanged) {
		return nil, ErrGoogleAccountConflict
	}
	if err != nil {
		return nil, err
	}
	if linked != nil && linked.TenantID == tenantID && sameEmail(linked.Email, identity.Email) {
		return linked, nil
	}
	if !identity.EmailOwnershipCurrent() {
		return nil, ErrGoogleLinkRequiresLogin
	}
	users, err := s.identityRepo.FindUsersByEmail(ctx, identity.Email)
	if err != nil {
		return nil, err
	}
	for _, user := range users {
		if user.TenantID != tenantID {
			continue
		}
		if linked != nil {
			// This Google account is already linked to another user.
			return nil, ErrGoogleAccountConflict
		}
		return s.linkGoogle(ctx, user, identity)
	}
	return nil, nil
}
