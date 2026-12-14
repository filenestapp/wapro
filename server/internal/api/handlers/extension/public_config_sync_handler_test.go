package extension

import "testing"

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
