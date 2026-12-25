package repositories

import (
	"strings"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/datatypes"
)

func TestAdminCallLogParticipantConditionsRequireAtLeastOneParty(t *testing.T) {
	if _, _, ok := adminCallLogParticipantConditions("", "", "", "", 0, 0); ok {
		t.Fatal("expected participant query without from/to to be invalid")
	}
}

func TestAdminCallLogParticipantConditionsUseExactFromToAndTenantScope(t *testing.T) {
	conditions, args, ok := adminCallLogParticipantConditions("6580844907@c.us", "6586424504@c.us", "3", "", 0, 0)
	if !ok {
		t.Fatal("expected participant query with from and to to be valid")
	}

	joined := strings.Join(conditions, " AND ")
	required := []string{
		"is_deleted = ?",
		"from_user IN ?",
		"caller_external_id IN ?",
		"caller_phone IN ?",
		"to_user IN ?",
		"callee_external_id IN ?",
		"callee_phone IN ?",
		"tenant_id = ?",
	}
	for _, condition := range required {
		if !strings.Contains(joined, condition) {
			t.Fatalf("expected condition %q, got %#v", condition, conditions)
		}
	}
	if len(args) != 8 {
		t.Fatalf("expected 8 args, got %#v", args)
	}
	fromTokens, ok := args[1].([]string)
	if !ok || len(fromTokens) == 0 || fromTokens[0] != "6580844907@c.us" {
		t.Fatalf("unexpected from participant tokens: %#v", args)
	}
	toTokens, ok := args[4].([]string)
	if !ok || len(toTokens) == 0 || toTokens[0] != "6586424504@c.us" {
		t.Fatalf("unexpected to participant tokens: %#v", args)
	}
	if args[7] != "3" {
		t.Fatalf("unexpected participant query args: %#v", args)
	}
}

func TestAdminCallLogParticipantConditionsAllowSingleParty(t *testing.T) {
	fromConditions, fromArgs, ok := adminCallLogParticipantConditions("6580844907@c.us", "", "", "", 0, 0)
	if !ok {
		t.Fatal("expected from-only participant query to be valid")
	}
	fromJoined := strings.Join(fromConditions, " AND ")
	if strings.Contains(fromJoined, "to_user IN ?") || strings.Contains(fromJoined, "callee_phone IN ?") {
		t.Fatalf("from-only query should not include to_user condition: %#v", fromConditions)
	}
	fromTokens, ok := fromArgs[1].([]string)
	if len(fromArgs) != 4 || !ok || len(fromTokens) == 0 || fromTokens[0] != "6580844907@c.us" {
		t.Fatalf("unexpected from-only args: %#v", fromArgs)
	}

	toConditions, toArgs, ok := adminCallLogParticipantConditions("", "6586424504@c.us", "", "", 0, 0)
	if !ok {
		t.Fatal("expected to-only participant query to be valid")
	}
	toJoined := strings.Join(toConditions, " AND ")
	if strings.Contains(toJoined, "from_user IN ?") || strings.Contains(toJoined, "caller_phone IN ?") {
		t.Fatalf("to-only query should not include from_user condition: %#v", toConditions)
	}
	toTokens, ok := toArgs[1].([]string)
	if len(toArgs) != 4 || !ok || len(toTokens) == 0 || toTokens[0] != "6586424504@c.us" {
		t.Fatalf("unexpected to-only args: %#v", toArgs)
	}
}

func TestAdminCallLogParticipantConditionsIncludeTimestampRange(t *testing.T) {
	conditions, args, ok := adminCallLogParticipantConditions("6580844907@c.us", "", "3", "", 1777507200, 1777593599)
	if !ok {
		t.Fatal("expected participant query with timestamp range to be valid")
	}

	joined := strings.Join(conditions, " AND ")
	required := []string{
		"timestamp >= ?",
		"timestamp <= ?",
	}
	for _, condition := range required {
		if !strings.Contains(joined, condition) {
			t.Fatalf("expected condition %q, got %#v", condition, conditions)
		}
	}

	if len(args) != 7 {
		t.Fatalf("expected 7 args, got %#v", args)
	}
	start, ok := args[5].(time.Time)
	if !ok || !start.Equal(time.Unix(1777507200, 0)) {
		t.Fatalf("unexpected start timestamp arg: %#v", args[5])
	}
	end, ok := args[6].(time.Time)
	if !ok || !end.Equal(time.Unix(1777593599, 0)) {
		t.Fatalf("unexpected end timestamp arg: %#v", args[6])
	}
	if args[5] == args[6] {
		t.Fatalf("unexpected timestamp args: %#v", args)
	}
}

func TestAdminCallLogParticipantConditionsIncludeUserScope(t *testing.T) {
	conditions, args, ok := adminCallLogParticipantConditions("6580844907@c.us", "", "3", "309", 0, 0)
	if !ok {
		t.Fatal("expected participant query with user scope to be valid")
	}

	joined := strings.Join(conditions, " AND ")
	if !strings.Contains(joined, "user_id = ?") {
		t.Fatalf("expected user_id condition, got %#v", conditions)
	}
	if len(args) != 6 || args[5] != "309" {
		t.Fatalf("unexpected user scoped args: %#v", args)
	}
}

func TestAdminCallLogListConditionsIncludeTenantSearchAndTimestampRange(t *testing.T) {
	conditions, args := adminCallLogListConditions(" call-ref ", "3", "309", 1777507200, 1777593599, nil, nil)

	joined := strings.Join(conditions, " AND ")
	required := []string{
		"tenant_id = ?",
		"user_id = ?",
		"call_id LIKE ?",
		"remote LIKE ?",
		"from_user LIKE ?",
		"to_user LIKE ?",
		"timestamp >= ?",
		"timestamp <= ?",
	}
	for _, condition := range required {
		if !strings.Contains(joined, condition) {
			t.Fatalf("expected condition %q, got %#v", condition, conditions)
		}
	}

	if len(args) != 8 {
		t.Fatalf("expected 8 args, got %#v", args)
	}
	if args[0] != "3" || args[1] != "309" {
		t.Fatalf("unexpected scope args: %#v", args)
	}
	for i := 2; i <= 5; i++ {
		if args[i] != "%call-ref%" {
			t.Fatalf("unexpected search arg at %d: %#v", i, args)
		}
	}
	start, ok := args[6].(time.Time)
	if !ok || !start.Equal(time.Unix(1777507200, 0)) {
		t.Fatalf("unexpected start timestamp arg: %#v", args[6])
	}
	end, ok := args[7].(time.Time)
	if !ok || !end.Equal(time.Unix(1777593599, 0)) {
		t.Fatalf("unexpected end timestamp arg: %#v", args[7])
	}
}

func TestAdminCallLogSearchLikesIncludeNormalizedDigits(t *testing.T) {
	likes := adminCallLogSearchLikes("+65 9342 4397")
	expected := []string{"%+65 9342 4397%", "%6593424397%"}
	if len(likes) != len(expected) {
		t.Fatalf("unexpected likes: %#v", likes)
	}
	for i := range expected {
		if likes[i] != expected[i] {
			t.Fatalf("unexpected like at %d: got %q want %q", i, likes[i], expected[i])
		}
	}
}

func TestAdminCallLogNeedsLookupSearchSkipsPhoneLikeTerms(t *testing.T) {
	if adminCallLogNeedsLookupSearch("6582015120") {
		t.Fatal("phone-like search should use indexed call-log fields without lookup prequeries")
	}
	if !adminCallLogNeedsLookupSearch("Bright") {
		t.Fatal("text search should still use contact and user lookup prequeries")
	}
}

func TestAdminCallLogSearchConditionSupportsContactPhoneAndMappingAliases(t *testing.T) {
	tokens := adminCallLogSearchExactTokens("6593424397")
	condition, args := adminCallLogSearchCondition("6593424397", []adminCallLogRemoteMatch{
		{TenantID: 0, UserID: 395, Remote: "263019636490321@lid"},
		{TenantID: 0, UserID: 395, Remote: "6593424397@c.us"},
	}, nil)
	required := []string{
		"from_user = ?",
		"to_user = ?",
		"tenant_id = ? AND user_id = ? AND remote = ?",
	}
	for _, item := range required {
		if !strings.Contains(condition, item) {
			t.Fatalf("expected condition to contain %q, got %s", item, condition)
		}
	}
	expectedArgs := len(tokens)*11 + 2*3
	if len(args) != expectedArgs {
		t.Fatalf("expected %d args for exact search tokens plus two matches, got %#v", expectedArgs, args)
	}
	matchOffset := len(tokens) * 11
	if args[matchOffset] != uint(0) || args[matchOffset+1] != uint(395) || args[matchOffset+2] != "263019636490321@lid" {
		t.Fatalf("unexpected first remote match args: %#v", args)
	}
	if strings.Contains(condition, "LIKE ?") {
		t.Fatalf("phone-like call-log search should use exact matches, got %s", condition)
	}
}

func TestAdminCallLogSearchConditionSupportsWhatsAppUserPhone(t *testing.T) {
	tokens := adminCallLogSearchExactTokens("6582015120")
	condition, args := adminCallLogSearchCondition("6582015120", nil, []uint{365})
	required := []string{
		"from_user = ?",
		"to_user = ?",
		"self_phone = ?",
		"remote_phone = ?",
		"caller_phone = ?",
		"callee_phone = ?",
		"user_id IN ?",
	}
	for _, item := range required {
		if !strings.Contains(condition, item) {
			t.Fatalf("expected condition to contain %q, got %s", item, condition)
		}
	}
	expectedArgs := len(tokens)*11 + 1
	if len(args) != expectedArgs {
		t.Fatalf("expected %d args for exact search tokens plus user match, got %#v", expectedArgs, args)
	}
	matches, ok := args[len(args)-1].([]uint)
	if !ok || len(matches) != 1 || matches[0] != 365 {
		t.Fatalf("unexpected user match args: %#v", args)
	}
	if strings.Contains(condition, "LIKE ?") {
		t.Fatalf("phone-like user search should use exact matches, got %s", condition)
	}
}

func TestAdminCallLogSearchExactTokensCoverPhoneAliases(t *testing.T) {
	tokens := adminCallLogSearchExactTokens("+65 8201 5120")
	for _, expected := range []string{"65 8201 5120", "6582015120", "+6582015120", "6582015120@c.us", "82015120"} {
		found := false
		for _, token := range tokens {
			if token == expected {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("expected token %q in %#v", expected, tokens)
		}
	}
}

func TestAdminCallLogContactSearchPredicateUsesMappingFields(t *testing.T) {
	predicate, args := adminCallLogContactSearchPredicate("ccm", []string{"%6582015120%"})
	for _, item := range []string{"ccm.lookup_value LIKE ?", "ccm.phone LIKE ?", "ccm.contact_external_id LIKE ?"} {
		if !strings.Contains(predicate, item) {
			t.Fatalf("expected predicate to contain %q, got %s", item, predicate)
		}
	}
	if len(args) != 3 {
		t.Fatalf("unexpected mapping predicate args: %#v", args)
	}
}

func TestAdminCallLogContactExactPredicateUsesIndexedFields(t *testing.T) {
	predicate, args := adminCallLogContactExactPredicate("ccm", []string{"6582015120", "6582015120@c.us"})
	for _, item := range []string{"ccm.lookup_value IN ?", "ccm.phone IN ?", "ccm.contact_external_id IN ?"} {
		if !strings.Contains(predicate, item) {
			t.Fatalf("expected predicate to contain %q, got %s", item, predicate)
		}
	}
	if strings.Contains(predicate, "LIKE") {
		t.Fatalf("exact mapping predicate should not use LIKE: %s", predicate)
	}
	if len(args) != 3 {
		t.Fatalf("unexpected exact predicate args: %#v", args)
	}
}

func TestAdminCallLogContactExternalIDsOnlyUsesRemote(t *testing.T) {
	externalIDs := adminCallLogContactExternalIDs(models.CloudCallLog{
		Remote: " 6580844907@c.us ",
		From:   "6580844907@c.us",
		To:     "6586424504@c.us",
	})

	if len(externalIDs) != 1 {
		t.Fatalf("expected one remote contact ID, got %#v", externalIDs)
	}
	if externalIDs[0] != "6580844907@c.us" {
		t.Fatalf("unexpected contact IDs: %#v", externalIDs)
	}
}

func TestAdminCallLogContactKeyIncludesTenantUserAndExternalID(t *testing.T) {
	key := adminCallLogContactKey(3, 309, "6580844907@c.us")
	if key != "3:309:6580844907@c.us" {
		t.Fatalf("unexpected contact key: %s", key)
	}
}

func TestAdminCallLogContactMappingKeysIncludeLookupAliases(t *testing.T) {
	contact := models.CloudContact{
		BaseModel:         models.BaseModel{ID: 323478},
		TenantID:          0,
		UserID:            395,
		ContactExternalID: "263019636490321@lid",
		Phone:             "6593424397",
		ContactInfo:       datatypes.JSON(`{"duplicateIds":["6593424397@c.us"]}`),
	}
	mappings := []models.CloudContactMapping{
		{
			TenantID:    0,
			UserID:      395,
			ContactID:   323478,
			LookupValue: "6593424397@c.us",
			Contact:     contact,
		},
	}

	result := mapAdminCallLogContactsByMappings([]models.CloudContact{contact}, mappings)

	for _, lookup := range []string{"263019636490321@lid", "6593424397", "6593424397@c.us"} {
		key := adminCallLogContactKey(0, 395, lookup)
		mapped, ok := result[key]
		if !ok {
			t.Fatalf("expected mapping for %s", lookup)
		}
		if mapped.ID != 323478 || mapped.Phone != "6593424397" {
			t.Fatalf("unexpected mapped contact for %s: %#v", lookup, mapped)
		}
	}
}

func TestAdminCallLogContactMappingsPreferTheExactID(t *testing.T) {
	contact := func(id uint, externalID, info string) models.CloudContact {
		return models.CloudContact{BaseModel: models.BaseModel{ID: id}, ContactExternalID: externalID, ContactInfo: datatypes.JSON(info)}
	}
	number := contact(1, "1@c.us", `{"duplicateIds":["2@lid"]}`)
	hidden := contact(2, "2@lid", `{}`)
	several := contact(3, "3@lid", `{"duplicateIds":["4@lid","5@lid"]}`)
	result := mapAdminCallLogContactsByMappings([]models.CloudContact{hidden}, []models.CloudContactMapping{
		{LookupValue: "2@lid", Contact: number},
		{LookupValue: "4@lid", Contact: several},
	})
	if got := result[adminCallLogContactKey(0, 0, "2@lid")]; got.ID != hidden.ID {
		t.Fatalf("a contact with this ID comes first, got %d", got.ID)
	}
	if got, ok := result[adminCallLogContactKey(0, 0, "4@lid")]; ok {
		t.Fatalf("unexpected contact %d", got.ID)
	}
}
