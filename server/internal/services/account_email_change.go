package services

import (
	"context"
	"crypto/sha256"
	"fmt"
	"regexp"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// TenantID and AdminID come from the authenticated context. Only recovery
// may explicitly select another tenant, after an operator verifies the case.
type MailboxChange struct {
	TenantID, AdminID                     uint
	Recovery                              bool
	CaseReference, NewEmail, Locale, Code string
}

var caseReference = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{2,95}$`)

func (s *AuthService) mailboxChange(ctx context.Context, input MailboxChange) (repositories.AccountCodeScope, error) {
	var empty repositories.AccountCodeScope
	if s.emailCodes == nil || s.identityRepo == nil {
		return empty, ErrEmailCodeUnavailable
	}
	if input.AdminID == 0 || input.TenantID == 0 || (input.Recovery && !caseReference.MatchString(input.CaseReference)) || (!input.Recovery && input.CaseReference != "") {
		return empty, ErrAttachRequiresAdmin
	}
	next, err := normalizeAttachEmail(input.NewEmail)
	if err != nil {
		return empty, err
	}
	owner, err := s.accountOwner(ctx, input.TenantID)
	if err != nil {
		return empty, err
	}
	if !input.Recovery {
		if _, err := normalizeAttachEmail(owner.Email); err != nil {
			return empty, repositories.ErrLinkAmbiguous
		}
	}
	if sameEmail(owner.Email, next) {
		return empty, ErrAccountEmailExists
	}
	return repositories.AccountCodeScope{
		TenantID: input.TenantID, OwnerID: owner.ID, OwnerEmail: NormalizeEmail(owner.Email),
		Change: &repositories.MailboxChangeScope{AdminID: input.AdminID, NewEmail: next, Recovery: input.Recovery, CaseReference: input.CaseReference, OwnerVersion: owner.CredentialVersion},
	}, nil
}

// Separate proofs by actor, workspace, owner, credential generation,
// recovery case, both addresses and stage. A code cannot switch flows.
func changeCodeKey(scope repositories.AccountCodeScope, stage string) string {
	c := scope.Change
	raw := fmt.Sprintf("%d/%d/%d/%t/%s/%s\x00%s", scope.OwnerID, c.OwnerVersion, c.AdminID, c.Recovery, c.CaseReference, scope.OwnerEmail, c.NewEmail)
	return fmt.Sprintf("transfer:%d:%s:%x", scope.TenantID, stage, sha256.Sum256([]byte(raw)))
}

// For a normal transfer the old code is spent atomically with issuing
// the new one. A failed reservation leaves the old proof usable.
func (s *AuthService) SendMailboxChangeCode(ctx context.Context, input MailboxChange) error {
	scope, err := s.mailboxChange(ctx, input)
	if err != nil {
		return err
	}
	if !input.Recovery && input.Code == "" {
		return s.emailCodes.issueAccount(ctx, changeCodeKey(scope, "old"), scope.OwnerEmail, input.Locale, scope, nil)
	}
	var approval *repositories.CodeRef
	if !input.Recovery {
		proof, err := s.emailCodes.Check(ctx, changeCodeKey(scope, "old"), models.EmailCodePurposeVerifyEmail, input.Code)
		if err != nil {
			return err
		}
		approval = &proof
	}
	return mailboxCodeError(s.emailCodes.issueAccount(ctx, changeCodeKey(scope, "new"), scope.Change.NewEmail, input.Locale, scope, approval))
}

func (s *AuthService) ConfirmMailboxChange(ctx context.Context, input MailboxChange) error {
	if input.Recovery {
		return ErrAttachRequiresAdmin
	}
	return s.confirmMailbox(ctx, input, "")
}

func recoveryDigest(token string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(token))) }

// The recipient supplies the link and the proof. Staff cannot pick the actor,
// tenant or support reference at confirmation time.
func (s *AuthService) CompleteRecovery(ctx context.Context, token, email, code string) error {
	if s.identityRepo == nil || s.emailCodes == nil {
		return ErrEmailCodeUnavailable
	}
	if len(token) != 64 || len(code) != 6 {
		return ErrInvalidCode
	}
	pending, err := s.identityRepo.FindRecovery(ctx, recoveryDigest(token))
	if err != nil {
		return err
	}
	if pending == nil {
		return ErrInvalidCode
	}
	return s.confirmMailbox(ctx, MailboxChange{TenantID: pending.TenantID, AdminID: pending.AdminID, CaseReference: pending.CaseReference, Recovery: true, NewEmail: email, Code: code}, pending.Issuance)
}

func (s *AuthService) confirmMailbox(ctx context.Context, input MailboxChange, issuance string) error {
	scope, err := s.mailboxChange(ctx, input)
	if err != nil {
		return err
	}
	ref, err := s.emailCodes.Check(ctx, changeCodeKey(scope, "new"), models.EmailCodePurposeVerifyEmail, input.Code)
	if err != nil {
		return err
	}
	if input.Recovery && (issuance == "" || ref.Issuance != issuance) {
		return ErrInvalidCode
	}
	invalidPassword, err := randomPasswordHash()
	if err != nil {
		return err
	}
	return mailboxCodeError(s.identityRepo.ChangeAccountEmail(ctx, repositories.AccountEmailChange{Scope: scope, Proof: ref, ReplacementPasswordHash: invalidPassword}))
}
