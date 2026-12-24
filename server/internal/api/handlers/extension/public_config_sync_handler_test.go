package extension

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestTenantPublicConfigLookupTenantIDsPreferTenantThenGlobal(t *testing.T) {
	tests := []struct {
		name     string
		tenantID uint
		want     []uint
	}{
		{name: "tenant users prefer tenant config before global", tenantID: 3, want: []uint{3, 0}},
		{name: "global users only use global config", tenantID: 0, want: []uint{0}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := tenantPublicConfigLookupTenantIDs(tt.tenantID)
			if len(got) != len(tt.want) {
				t.Fatalf("expected %#v, got %#v", tt.want, got)
			}
			for i := range tt.want {
				if got[i] != tt.want[i] {
					t.Fatalf("expected %#v, got %#v", tt.want, got)
				}
			}
		})
	}
}

type sharedContentBilling struct {
	services.BillingService
	err error
}

const seatOverLimitID = 99

func (b sharedContentBilling) CheckUserFeature(_ context.Context, user *models.User, feature string) error {
	if feature != "team_portal" {
		return errors.New("unexpected feature " + feature)
	}
	if user.ID == seatOverLimitID {
		return services.ErrUpgradeRequired
	}
	return b.err
}

func TestSharedConfigFollowsThePlan(t *testing.T) {
	down := errors.New("down")
	for _, tc := range []struct {
		name   string
		tenant uint
		user   uint
		err    error
		want   []uint
		fails  bool
	}{
		{"plan with team_portal", 7, 1, nil, []uint{7, 0}, false},
		{"plan without it gets the global settings", 7, 1, services.ErrUpgradeRequired, []uint{0}, false},
		{"a seat over the limit gets the global settings", 7, seatOverLimitID, nil, []uint{0}, false},
		{"guest", 0, 0, down, []uint{0}, false},
		{"plan cannot be read", 7, 1, down, nil, true},
	} {
		h := NewPublicConfigSyncHandler(nil, sharedContentBilling{err: tc.err}, nil)
		user := &models.User{TenantID: tc.tenant}
		user.ID = tc.user
		got, err := h.sharedConfigTenantIDs(context.Background(), user)
		if (err != nil) != tc.fails || !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: got %v, %v", tc.name, got, err)
		}
	}
}
