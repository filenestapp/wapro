package services

import (
	"context"
	"sort"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// GetUserSubscriptionSnapshot is the subscription of the workspace as this user may use it.
func (s *billingService) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*SubscriptionSnapshot, error) {
	snapshot, countErr, err := s.readSubscription(ctx, user.TenantID)
	if err != nil || user.TenantID == 0 || s.userRepo == nil || snapshot.EffectivePlanCode == PlanCodeFree {
		return snapshot, err
	}
	if countErr != nil {
		// Without the number nobody knows whether the plan covers this seat.
		return nil, countErr
	}
	if snapshot.SeatsUsed <= int64(snapshot.SeatLimit) {
		return snapshot, nil
	}
	before, err := s.userRepo.CountSeatsBefore(ctx, user)
	if err != nil {
		return nil, err
	}
	if before < int64(snapshot.SeatLimit) {
		return snapshot, nil
	}
	snapshot.withholdPlan()
	snapshot.SeatOverLimit = true
	return snapshot, nil
}

// CheckUserFeature is CheckFeature for one user of the workspace.
func (s *billingService) CheckUserFeature(ctx context.Context, user *models.User, featureKey string) error {
	snapshot, err := s.GetUserSubscriptionSnapshot(ctx, user)
	if err != nil {
		return err
	}
	if !snapshot.Features[featureKey] {
		return ErrUpgradeRequired
	}
	return nil
}

// withholdPlan leaves the Free functions and no lease for offline use. The subscription itself
// is still reported.
func (s *SubscriptionSnapshot) withholdPlan() {
	free := entitlementsForPlanCode(PlanCodeFree)
	s.EffectivePlanCode = PlanCodeFree
	s.Features = free.Features
	s.Pages = free.Pages
	s.Operations = free.Operations
	s.EntitlementToken = ""
	s.EntitlementExpiresAt = 0
}

// OrderSeats sorts the users of a workspace in the order that keeps the plan: the owner first,
// then as they joined. UserRepository.CountSeatsBefore applies the same order in SQL.
func OrderSeats(users []models.User) {
	sort.SliceStable(users, func(i, j int) bool {
		a, b := models.IsAccountOwner(&users[i]), models.IsAccountOwner(&users[j])
		if a != b {
			return a
		}
		if x, y := users[i].JoinedAt, users[j].JoinedAt; x != nil && y != nil && !x.Equal(*y) {
			return x.Before(*y)
		}
		return users[i].ID < users[j].ID
	})
}
