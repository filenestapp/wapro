package services

import (
	"context"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrEmailCodeUnavailable    = errors.New("email verification is not available")
	ErrGoogleAccountConflict   = errors.New("google account is linked to a different user")
	ErrGoogleLinkRequiresLogin = errors.New("google cannot be used for this existing account; sign in with email and password")
	ErrGoogleEmailCodeRequired = errors.New("email code required to create an account with this google address")
	ErrPasswordTooLong         = errors.New("password must be at most 72 bytes")
	ErrEmailTooLong            = errors.New("email must be at most 191 characters")
	ErrNameRequired            = errors.New("a name must not be blank")
	ErrOwnerRequired           = errors.New("only the workspace owner can do this")
	ErrNameTooLong             = errors.New("display and workspace names must be at most 255 characters")
)

// maxNameLength matches the varchar(255) display/workspace name columns.
const maxNameLength = 255

// maxEmailLength matches the varchar(191) email columns.
const maxEmailLength = 191

// validateNewPassword enforces at least 8 characters and bcrypt's 72-byte input limit.
func validateNewPassword(password string) error {
	if utf8.RuneCountInString(password) < 8 {
		return ErrWeakPassword
	}
	if len(password) > 72 {
		return ErrPasswordTooLong
	}
	return nil
}

func validateEmailLength(email string) error {
	if utf8.RuneCountInString(email) > maxEmailLength {
		return ErrEmailTooLong
	}
	return nil
}

// SendEmailCodeRequest is the body of POST /api/auth/email/send-code.
type SendEmailCodeRequest struct {
	Email   string `json:"email" binding:"required,email"`
	Purpose string `json:"purpose"`
	Locale  string `json:"locale"`
}

// ResetPasswordRequest is the body of POST /api/auth/password/reset.
type ResetPasswordRequest struct {
	Email       string `json:"email" binding:"required,email"`
	Code        string `json:"code"`
	NewPassword string `json:"newPassword" binding:"required"`
}

// GoogleSignInRequest is the body of POST /api/auth/google.
type GoogleSignInRequest struct {
	IDToken string `json:"idToken" binding:"required"`
	// EmailCode is a `register` email code, required only when Google cannot vouch for current
	// ownership of the address (GOOGLE_EMAIL_CODE_REQUIRED).
	EmailCode     string `json:"emailCode"`
	WorkspaceName string `json:"workspaceName"`
	Locale        string `json:"locale"`
}

// GoogleExchangeRequest is the body of POST /api/auth/google/exchange.
type GoogleExchangeRequest struct {
	Code          string `json:"code" binding:"required"`
	EmailCode     string `json:"emailCode"`
	CodeVerifier  string `json:"codeVerifier" binding:"required"`
	RedirectURI   string `json:"redirectUri"`
	WorkspaceName string `json:"workspaceName"`
	Locale        string `json:"locale"`
}

// SetIdentityRepository wires storage for Google links and session revocation.
func (s *AuthService) SetIdentityRepository(repo repositories.AuthIdentityRepository) {
	s.identityRepo = repo
}

// SetEmailCodeService wires email verification codes. When required is true,
// registration must present a valid code.
func (s *AuthService) SetEmailCodeService(svc *EmailCodeService, required bool) {
	s.emailCodes = svc
	s.requireEmailCode = required
}

// SetGoogleAuth wires Google ID token verification and desktop code exchange.
func (s *AuthService) SetGoogleAuth(verifier GoogleTokenVerifier, exchanger GoogleCodeExchanger) {
	s.googleVerifier = verifier
	s.googleExchanger = exchanger
}

// Reserve the same addresses as workspace email binding, without excluding
// any admin. Inactive users may regain access, but are never login candidates.
func (s *AuthService) registrationBlocked(ctx context.Context, email string) (bool, error) {
	return s.identityRepo.AttachEmailTaken(ctx, email, 0)
}

// SendEmailCode issues a code. The response does not reveal whether the email is registered:
// a code is always stored (and the cooldown applied); whether it is emailed is decided in the
// background, so neither the body nor the timing depends on account existence.
func (s *AuthService) SendEmailCode(ctx context.Context, req SendEmailCodeRequest) error {
	if !validPurpose(req.Purpose) {
		return ErrInvalidPurpose
	}
	email := NormalizeEmail(req.Email)
	if err := validateEmailLength(email); err != nil {
		return err
	}
	if s.emailCodes == nil || s.identityRepo == nil {
		return ErrEmailCodeUnavailable
	}
	purpose := req.Purpose
	return s.emailCodes.Issue(ctx, email, purpose, req.Locale, func(bg context.Context) (bool, error) {
		if purpose == models.EmailCodePurposeResetPassword {
			// Mail a reset code only to an address that a reset would actually change.
			return s.identityRepo.HasRecoverableIdentity(bg, email)
		}
		blocked, err := s.registrationBlocked(bg, email)
		return !blocked, err
	})
}

// ResetPassword sets a new password on every identity that uses the proven email, atomically
// revoking admin sessions and API keys and invalidating previously issued extension JWTs.
func (s *AuthService) ResetPassword(ctx context.Context, req ResetPasswordRequest) error {
	if err := validateNewPassword(req.NewPassword); err != nil {
		return err
	}
	email := NormalizeEmail(req.Email)
	if err := validateEmailLength(email); err != nil {
		return err
	}
	if s.emailCodes == nil || s.identityRepo == nil {
		return ErrEmailCodeUnavailable
	}
	// Check the code before the (expensive) password hash; it is consumed in the transaction.
	ref, err := s.emailCodes.Check(ctx, email, models.EmailCodePurposeResetPassword, req.Code)
	if err != nil {
		return err
	}
	hashBytes, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	// Consuming the code, resolving the identities and updating them happen in one transaction,
	// so a failure never burns a valid code and no identity can change in between.
	err = s.identityRepo.ResetCredentials(ctx, repositories.CredentialReset{
		Code:         ref,
		Email:        email,
		PasswordHash: string(hashBytes),
	})
	switch {
	case errors.Is(err, repositories.ErrCodeNotConsumable), errors.Is(err, repositories.ErrNoIdentityForEmail):
		return ErrInvalidCode
	default:
		return mailboxCodeError(err)
	}
}

// SignInWithGoogle verifies a Google ID token and signs in, links, or creates the account.
func (s *AuthService) SignInWithGoogle(ctx context.Context, req GoogleSignInRequest) (*SelfServeAuthResult, error) {
	if s.googleVerifier == nil {
		return nil, ErrGoogleNotConfigured
	}
	identity, err := s.googleVerifier.Verify(ctx, req.IDToken)
	if err != nil {
		return nil, err
	}
	return s.signInGoogleIdentity(ctx, identity, req.WorkspaceName, req.Locale, req.EmailCode)
}

// ExchangeGoogleCode completes the desktop loopback PKCE flow.
func (s *AuthService) ExchangeGoogleCode(ctx context.Context, req GoogleExchangeRequest) (*SelfServeAuthResult, error) {
	if s.googleVerifier == nil || s.googleExchanger == nil {
		return nil, ErrGoogleNotConfigured
	}
	if err := ValidateLoopbackRedirect(req.RedirectURI); err != nil {
		return nil, err
	}
	idToken, err := s.googleExchanger.Exchange(ctx, req.Code, req.CodeVerifier, req.RedirectURI)
	if err != nil {
		return nil, err
	}
	identity, err := s.googleVerifier.Verify(ctx, idToken)
	if err != nil {
		return nil, err
	}
	return s.signInGoogleIdentity(ctx, identity, req.WorkspaceName, req.Locale, req.EmailCode)
}

func (s *AuthService) signInGoogleIdentity(ctx context.Context, identity *GoogleIdentity, workspaceName, locale, emailCode string) (*SelfServeAuthResult, error) {
	if s.identityRepo == nil {
		return nil, ErrGoogleNotConfigured
	}
	if err := validateEmailLength(identity.Email); err != nil {
		return nil, err
	}
	user, err := s.identityRepo.FindUserByGoogleSub(ctx, identity.Subject)
	if errors.Is(err, repositories.ErrLinkIdentityChanged) {
		return nil, ErrGoogleAccountConflict
	}
	if err != nil {
		return nil, err
	}
	if user == nil {
		users, err := s.identityRepo.FindUsersByEmail(ctx, identity.Email)
		if err != nil {
			return nil, err
		}
		admins, err := s.identityRepo.FindAdminUsersByEmail(ctx, identity.Email)
		if err != nil {
			return nil, err
		}
		switch {
		case len(users) == 1:
			existing := users[0]
			if existing.GoogleSub != nil && *existing.GoogleSub != identity.Subject {
				return nil, ErrGoogleAccountConflict
			}
			if !identity.EmailOwnershipCurrent() {
				// Google cannot vouch that this account owns the address today, so it is not
				// linked; the account keeps signing in with email and password.
				return nil, ErrGoogleLinkRequiresLogin
			}
			// The link returns the user as it committed, so tokens below carry that credential
			// version even if a reset commits right after.
			user, err = s.linkGoogle(ctx, existing, identity)
			if err != nil {
				return nil, err
			}
		case len(users) > 1:
			// The email is used by several workspaces; we cannot tell which one to link.
			return nil, ErrGoogleLinkRequiresLogin
		case len(admins) > 0:
			// An admin identity (active or not, by email or username) already owns this email.
			return nil, ErrEmailExists
		default:
			if utf8.RuneCountInString(strings.TrimSpace(workspaceName)) > maxNameLength {
				return nil, ErrNameTooLong
			}
			// A collation-only match reserves the address but cannot establish
			// ownership. Return the same conflict as email registration before
			// requesting or consuming any proof for a new workspace.
			if taken, err := s.registrationBlocked(ctx, identity.Email); err != nil {
				return nil, err
			} else if taken {
				return nil, ErrEmailExists
			}
			var proof *repositories.CodeRef
			if !identity.EmailOwnershipCurrent() {
				// Google cannot vouch for current ownership of this address, so require the same
				// mailbox proof as email registration before creating an account with it.
				if strings.TrimSpace(emailCode) == "" {
					return nil, ErrGoogleEmailCodeRequired
				}
				if s.emailCodes == nil {
					return nil, ErrEmailCodeUnavailable
				}
				ref, err := s.emailCodes.Check(ctx, identity.Email, models.EmailCodePurposeRegister, emailCode)
				if err != nil {
					return nil, err
				}
				proof = &ref
			}
			sub := identity.Subject
			if locale == "" {
				locale = identity.Locale
			}
			displayName := identity.Name
			if r := []rune(displayName); len(r) > maxNameLength {
				displayName = string(r[:maxNameLength])
			}
			return s.createWorkspaceOwner(ctx, newOwnerParams{
				Email:         identity.Email,
				DisplayName:   displayName,
				WorkspaceName: workspaceName,
				Locale:        locale,
				EmailVerified: true,
				Proof:         proof,
				GoogleSub:     &sub,
				ProfileImage:  identity.Picture,
			})
		}
	}

	if !strings.EqualFold(user.Status, "active") {
		// Same rule as UserRepository.FindByID and token authentication.
		return nil, ErrTenantInactive
	}
	if user.TenantID == 0 {
		return nil, ErrInvalidCredentials
	}
	tenant, err := s.tenantRepo.FindByID(ctx, user.TenantID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if tenant == nil || !tenant.IsActive {
		return nil, ErrTenantInactive
	}
	now := time.Now().UTC()
	user.LastLoginAt = &now
	_ = s.identityRepo.TouchLastLogin(ctx, user.ID, now)

	res, err := s.buildSelfServeAuthResult(ctx, user, tenant)
	if err != nil {
		return nil, err
	}
	// An admin session is issued only when Google proves the account's current email: a linked
	// subject whose workspace email has since changed signs in to the extension only.
	if !sameEmail(identity.Email, user.Email) {
		return res, nil
	}
	admins, err := s.identityRepo.FindAdminUsersByEmail(ctx, user.Email)
	if err != nil {
		return nil, err
	}
	for _, admin := range admins {
		if admin.IsActive && repositories.RecoverableAdmin(admin, user.Email) && *admin.TenantID == user.TenantID {
			res.AdminToken, err = s.guardedAdminSession(ctx, repositories.AdminSessionGrant{
				UserID:            user.ID,
				Subject:           identity.Subject,
				CredentialVersion: user.CredentialVersion,
				AdminUserID:       admin.ID,
				TenantID:          user.TenantID,
				Email:             user.Email,
			}, AdminClient{})
			if err != nil {
				return nil, err
			}
			break
		}
	}
	return res, nil
}

// guardedAdminSession issues an admin session only if the grant still holds when the session is
// inserted (see CreateAdminSessionFor); it returns "" when it no longer does.
func (s *AuthService) guardedAdminSession(ctx context.Context, grant repositories.AdminSessionGrant, client AdminClient) (string, error) {
	tok, err := s.GenerateRandomToken()
	if err != nil {
		return "", err
	}
	created, err := s.identityRepo.CreateAdminSessionFor(ctx, grant, &models.AdminSession{
		Token:     tok,
		ExpiresAt: time.Now().Add(24 * time.Hour),
		IPAddress: client.IPAddress,
		UserAgent: client.UserAgent,
		IsActive:  true,
	})
	if err != nil || !created {
		return "", err
	}
	return tok, nil
}

// linkGoogle attaches a Google identity to an existing account with the same email. The
// repository locks and revalidates the account; if its email is still unverified when the link
// commits, someone else may have registered it first, so its password is cleared, the
// workspace's same-email admin passwords are replaced, their sessions and API keys revoked and
// the workspace's extension JWTs invalidated, all in the same transaction as the link.
func (s *AuthService) linkGoogle(ctx context.Context, user *models.User, identity *GoogleIdentity) (*models.User, error) {
	adminHash, err := randomPasswordHash()
	if err != nil {
		return nil, err
	}
	linked, err := s.identityRepo.LinkGoogle(ctx, repositories.GoogleLink{
		UserID:            user.ID,
		TenantID:          user.TenantID,
		Email:             identity.Email,
		Subject:           identity.Subject,
		AdminPasswordHash: adminHash,
	})
	switch {
	case errors.Is(err, repositories.ErrLinkIdentityChanged):
		// Another request linked a different Google account, or the account changed.
		return nil, ErrGoogleAccountConflict
	case errors.Is(err, repositories.ErrLinkAccountInactive):
		return nil, ErrTenantInactive
	case errors.Is(err, repositories.ErrLinkAmbiguous):
		return nil, ErrGoogleLinkRequiresLogin
	case err != nil:
		return nil, err
	}
	return linked, nil
}

// AuthErrorPayload maps auth errors to an HTTP status and contract error code.
// ok is false for errors that are not part of the auth error contract.
func AuthErrorPayload(err error) (status int, code string, message string, retryAfterSeconds int, ok bool) {
	var cooldown *ResendCooldownError
	switch {
	case errors.As(err, &cooldown):
		secs := int(math.Ceil(cooldown.RetryAfter.Seconds()))
		if secs < 1 {
			secs = 1
		}
		return http.StatusTooManyRequests, "RESEND_COOLDOWN", "A code was sent recently. Please wait before requesting another.", secs, true
	case errors.Is(err, repositories.ErrLinkIdentityChanged), errors.Is(err, repositories.ErrCodeNotConsumable):
		return http.StatusConflict, "ACCOUNT_EMAIL_CHANGED", "The account changed. Start again.", 0, true
	case errors.Is(err, repositories.ErrLinkAmbiguous), errors.Is(err, ErrAccountMailboxInvalid), errors.Is(err, repositories.ErrRecoveryPending):
		return http.StatusConflict, "ACCOUNT_RECOVERY_REQUIRED", "Contact platform support to reconcile account ownership.", 0, true
	case errors.Is(err, ErrInvalidCode):
		return http.StatusBadRequest, "INVALID_CODE", "The verification code is incorrect.", 0, true
	case errors.Is(err, ErrCodeExpired):
		return http.StatusBadRequest, "CODE_EXPIRED", "The verification code has expired. Request a new one.", 0, true
	case errors.Is(err, ErrTooManyAttempts):
		return http.StatusTooManyRequests, "TOO_MANY_ATTEMPTS", "Too many incorrect attempts. Request a new code.", 0, true
	case errors.Is(err, ErrPasswordTooLong):
		return http.StatusBadRequest, "PASSWORD_TOO_LONG", "Password must be at most 72 bytes.", 0, true
	case errors.Is(err, ErrNameTooLong):
		return http.StatusBadRequest, "NAME_TOO_LONG", "Display and workspace names must be at most 255 characters.", 0, true
	case errors.Is(err, ErrEmailTooLong):
		return http.StatusBadRequest, "EMAIL_TOO_LONG", "Email must be at most 191 characters.", 0, true
	case errors.Is(err, ErrInvalidPurpose):
		return http.StatusBadRequest, "INVALID_PURPOSE", "Unsupported verification purpose.", 0, true
	case errors.Is(err, ErrEmailCodeUnavailable):
		return http.StatusServiceUnavailable, "EMAIL_CODE_UNAVAILABLE", "Email verification is not available.", 0, true
	case errors.Is(err, ErrGoogleNotConfigured):
		return http.StatusServiceUnavailable, "GOOGLE_NOT_CONFIGURED", "Google sign-in is not available.", 0, true
	case errors.Is(err, ErrGoogleUnavailable):
		return http.StatusServiceUnavailable, "GOOGLE_UNAVAILABLE", "Google sign-in is temporarily unavailable. Please try again later.", 0, true
	case errors.Is(err, ErrGoogleEmailUnverified):
		return http.StatusUnauthorized, "GOOGLE_EMAIL_UNVERIFIED", "Your Google account email is not verified.", 0, true
	case errors.Is(err, ErrGoogleTokenInvalid):
		return http.StatusUnauthorized, "GOOGLE_TOKEN_INVALID", "Google sign-in failed. Please try again.", 0, true
	case errors.Is(err, ErrInvalidRedirectURI):
		return http.StatusBadRequest, "INVALID_REDIRECT_URI", "Redirect URI must be a loopback address.", 0, true
	case errors.Is(err, ErrNoAdminAccess):
		return http.StatusForbidden, "NO_ADMIN_ACCESS", "This Google account has no Admin Portal access.", 0, true
	case errors.Is(err, ErrGoogleEmailCodeRequired):
		return http.StatusConflict, "GOOGLE_EMAIL_CODE_REQUIRED", "Confirm your email address to finish signing up with Google.", 0, true
	case errors.Is(err, ErrGoogleLinkRequiresLogin):
		return http.StatusConflict, "GOOGLE_LINK_REQUIRES_LOGIN", "An account with this email already exists. Sign in to it with your email and password.", 0, true
	case errors.Is(err, ErrEmailVerificationRequired):
		return http.StatusForbidden, "EMAIL_VERIFICATION_REQUIRED", "Verify your account email to use this feature.", 0, true
	case errors.Is(err, ErrAccountEmailExists), errors.Is(err, repositories.ErrAccountOwnerExists):
		return http.StatusConflict, "ACCOUNT_EMAIL_EXISTS", "This workspace already has an account email. Verify that one instead.", 0, true
	case errors.Is(err, ErrAttachRequiresAdmin), errors.Is(err, repositories.ErrAttachNotAllowed):
		return http.StatusForbidden, "ATTACH_REQUIRES_ADMIN", "Ask your workspace admin to add the account email in the WAPro Admin Portal.", 0, true
	case errors.Is(err, ErrAttachEmailInUse), errors.Is(err, repositories.ErrEmailInUse):
		return http.StatusConflict, "EMAIL_IN_USE", "This email is already used by another WAPro account.", 0, true
	case errors.Is(err, repositories.ErrInvitationInvalid):
		return http.StatusBadRequest, "INVITATION_INVALID", "This invitation is no longer valid. Ask your administrator to send it again.", 0, true
	case errors.Is(err, ErrConsentRequired):
		return http.StatusBadRequest, "CONSENT_REQUIRED", "Confirm that administrators of the workspace can see your synced chats.", 0, true
	case errors.Is(err, ErrInvalidEmail):
		return http.StatusBadRequest, "INVALID_EMAIL", "Enter a valid email address.", 0, true
	case errors.Is(err, ErrNoAccountEmail):
		return http.StatusConflict, "NO_ACCOUNT_EMAIL", "This workspace has no account email to verify. Sign in with an email account.", 0, true
	case errors.Is(err, ErrGoogleAccountConflict):
		return http.StatusConflict, "GOOGLE_ACCOUNT_CONFLICT", "This sign-in conflicts with an existing account's Google link.", 0, true
	}
	return 0, "", "", 0, false
}

func sameEmail(a, b string) bool {
	return NormalizeEmail(a) == NormalizeEmail(b)
}
