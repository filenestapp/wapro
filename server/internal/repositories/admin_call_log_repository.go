package repositories

import (
	"context"
	"strconv"
	"strings"
	"time"
	"unicode"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type AdminCallLogRepository interface {
	List(ctx context.Context, page, limit int, search, tenantID, userID string, startTimestamp, endTimestamp int64) ([]models.CloudCallLog, int64, error)
	ListByParticipants(ctx context.Context, page, limit int, from, to, tenantID, userID string, startTimestamp, endTimestamp int64) ([]models.CloudCallLog, int64, error)
	FindContactsForLogs(ctx context.Context, logs []models.CloudCallLog) (map[string]models.CloudContact, error)
	FindUsersForLogs(ctx context.Context, logs []models.CloudCallLog) (map[uint]models.User, error)
	// Get finds the record of one user, or the first one with this call ID when userID is 0.
	Get(ctx context.Context, id string, tenantID *uint, userID uint) (*models.CloudCallLog, error)
	Delete(ctx context.Context, id string, tenantID, userID uint) error
}

type adminCallLogRepository struct {
	db *gorm.DB
}

const adminCallLogSearchCollation = "utf8mb4_unicode_ci"
const adminCallLogSearchRemoteMatchLimit = 1000

type adminCallLogRemoteMatch struct {
	TenantID uint   `gorm:"column:tenant_id"`
	UserID   uint   `gorm:"column:user_id"`
	Remote   string `gorm:"column:remote"`
}

type adminCallLogSearchTerms struct {
	Likes       []string
	ExactTokens []string
	PhoneLike   bool
}

func NewAdminCallLogRepository(db *gorm.DB) AdminCallLogRepository {
	return &adminCallLogRepository{db: db}
}

func adminCallLogListConditions(search, tenantID, userID string, startTimestamp, endTimestamp int64, remoteMatches []adminCallLogRemoteMatch, userMatches []uint) ([]string, []any) {
	search = strings.TrimSpace(search)
	tenantID = strings.TrimSpace(tenantID)
	userID = strings.TrimSpace(userID)

	conditions := make([]string, 0, 4)
	args := make([]any, 0, 16)
	if tenantID != "" {
		conditions = append(conditions, "tenant_id = ?")
		args = append(args, tenantID)
	}
	if userID != "" {
		conditions = append(conditions, "user_id = ?")
		args = append(args, userID)
	}
	if search != "" {
		searchCondition, searchArgs := adminCallLogSearchCondition(search, remoteMatches, userMatches)
		conditions = append(conditions, searchCondition)
		args = append(args, searchArgs...)
	}
	if startTimestamp > 0 {
		conditions = append(conditions, "timestamp >= ?")
		args = append(args, time.Unix(startTimestamp, 0))
	}
	if endTimestamp > 0 {
		conditions = append(conditions, "timestamp <= ?")
		args = append(args, time.Unix(endTimestamp, 0))
	}
	return conditions, args
}

func adminCallLogSearchCondition(search string, remoteMatches []adminCallLogRemoteMatch, userMatches []uint) (string, []any) {
	terms := adminCallLogSearchTermsFor(search)
	conditions := make([]string, 0, len(terms.ExactTokens)+len(terms.Likes)+2)
	args := make([]any, 0, (len(terms.ExactTokens)+len(terms.Likes))*4+len(remoteMatches)*3+1)

	for _, token := range terms.ExactTokens {
		conditions = append(conditions, `(
			call_id = ? OR
			remote = ? OR
			from_user = ? OR
			to_user = ? OR
			self_phone = ? OR
			remote_phone = ? OR
			caller_phone = ? OR
			callee_phone = ? OR
			remote_external_id = ? OR
			caller_external_id = ? OR
			callee_external_id = ?
		)`)
		args = append(args, token, token, token, token, token, token, token, token, token, token, token)
	}
	for _, like := range terms.Likes {
		conditions = append(conditions, `(
			call_id LIKE ? OR
			remote LIKE ? OR
			from_user LIKE ? OR
			to_user LIKE ?
		)`)
		args = append(args, like, like, like, like)
	}
	if len(remoteMatches) > 0 {
		matchConditions := make([]string, 0, len(remoteMatches))
		for _, match := range remoteMatches {
			if strings.TrimSpace(match.Remote) == "" {
				continue
			}
			matchConditions = append(matchConditions, "(tenant_id = ? AND user_id = ? AND remote = ?)")
			args = append(args, match.TenantID, match.UserID, match.Remote)
		}
		if len(matchConditions) > 0 {
			conditions = append(conditions, "("+strings.Join(matchConditions, " OR ")+")")
		}
	}
	if len(userMatches) > 0 {
		conditions = append(conditions, "user_id IN ?")
		args = append(args, userMatches)
	}

	return "(" + strings.Join(conditions, " OR ") + ")", args
}

func adminCallLogPartialNumberCondition(search string) (string, []any) {
	like := "%" + adminCallLogDigitsOnly(search) + "%"
	columns := []string{"remote", "from_user", "to_user", "self_phone", "remote_phone", "caller_phone", "callee_phone"}
	conditions := make([]string, 0, len(columns))
	args := make([]any, 0, len(columns))
	for _, column := range columns {
		conditions = append(conditions, column+" LIKE ?")
		args = append(args, like)
	}
	return "(" + strings.Join(conditions, " OR ") + ")", args
}

func adminCallLogContactExactPredicate(alias string, tokens []string) (string, []any) {
	return "(" + alias + ".lookup_value IN ? OR " + alias + ".phone IN ? OR " + alias + ".contact_external_id IN ?)", []any{tokens, tokens, tokens}
}

func adminCallLogContactSearchPredicate(alias string, likes []string) (string, []any) {
	conditions := make([]string, 0, len(likes))
	args := make([]any, 0, len(likes)*3)
	for _, like := range likes {
		conditions = append(conditions, "("+alias+".lookup_value LIKE ? OR "+alias+".phone LIKE ? OR "+alias+".contact_external_id LIKE ?)")
		args = append(args, like, like, like)
	}
	return strings.Join(conditions, " OR "), args
}

func adminCallLogCloudContactSearchPredicate(alias string, likes []string) (string, []any) {
	conditions := make([]string, 0, len(likes))
	args := make([]any, 0, len(likes)*3)
	for _, like := range likes {
		conditions = append(conditions, "("+alias+".phone LIKE ? OR "+alias+".display_name LIKE ? OR "+alias+".contact_external_id LIKE ?)")
		args = append(args, like, like, like)
	}
	return strings.Join(conditions, " OR "), args
}

func adminCallLogSearchTermsFor(search string) adminCallLogSearchTerms {
	trimmed := strings.TrimSpace(search)
	if trimmed == "" {
		return adminCallLogSearchTerms{}
	}

	if adminCallLogIsPhoneLikeSearch(trimmed) {
		return adminCallLogSearchTerms{
			ExactTokens: adminCallLogSearchExactTokens(trimmed),
			PhoneLike:   true,
		}
	}

	return adminCallLogSearchTerms{Likes: adminCallLogSearchLikes(trimmed)}
}

func adminCallLogIsPhoneLikeSearch(search string) bool {
	normalized := strings.TrimSpace(search)
	normalized = strings.TrimSuffix(normalized, "@c.us")
	normalized = strings.TrimSuffix(normalized, "@s.whatsapp.net")
	if adminCallLogDigitsOnly(normalized) == "" {
		return false
	}
	for _, r := range normalized {
		if unicode.IsDigit(r) {
			continue
		}
		switch r {
		case '+', ' ', '-', '(', ')':
			continue
		default:
			return false
		}
	}
	return true
}

func adminCallLogSearchExactTokens(search string) []string {
	raw := strings.TrimSpace(search)
	noPlus := strings.TrimPrefix(raw, "+")
	withoutJID := strings.TrimSuffix(noPlus, "@c.us")
	withoutJID = strings.TrimSuffix(withoutJID, "@s.whatsapp.net")
	digits := adminCallLogDigitsOnly(withoutJID)

	values := []string{raw, noPlus, withoutJID, digits}
	if digits != "" {
		values = append(values, "+"+digits, digits+"@c.us", digits+"@s.whatsapp.net")
		if len(digits) > 8 {
			values = append(values, digits[len(digits)-8:])
		}
	}

	seen := map[string]struct{}{}
	tokens := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		tokens = append(tokens, value)
	}
	return tokens
}

func adminCallLogDigitsOnly(value string) string {
	var digits strings.Builder
	for _, r := range value {
		if unicode.IsDigit(r) {
			digits.WriteRune(r)
		}
	}
	return digits.String()
}

func adminCallLogSearchLikes(search string) []string {
	trimmed := strings.TrimSpace(search)
	if trimmed == "" {
		return []string{}
	}

	terms := []string{trimmed}
	var digits strings.Builder
	for _, r := range trimmed {
		if unicode.IsDigit(r) {
			digits.WriteRune(r)
		}
	}
	digitTerm := digits.String()
	if digitTerm != "" && digitTerm != trimmed {
		terms = append(terms, digitTerm)
	}

	likes := make([]string, 0, len(terms))
	seen := map[string]bool{}
	for _, term := range terms {
		like := "%" + term + "%"
		if !seen[like] {
			likes = append(likes, like)
			seen[like] = true
		}
	}
	return likes
}

func adminCallLogNeedsLookupSearch(search string) bool {
	terms := adminCallLogSearchTermsFor(search)
	return len(terms.Likes) > 0 && !terms.PhoneLike
}

func (r *adminCallLogRepository) List(ctx context.Context, page, limit int, search, tenantID, userID string, startTimestamp, endTimestamp int64) ([]models.CloudCallLog, int64, error) {
	offset := (page - 1) * limit
	query := r.db.WithContext(ctx).Model(&models.CloudCallLog{})

	var remoteMatches []adminCallLogRemoteMatch
	var userMatches []uint
	if adminCallLogNeedsLookupSearch(search) {
		var err error
		remoteMatches, err = r.findSearchRemoteMatches(ctx, search, tenantID, userID)
		if err != nil {
			return nil, 0, err
		}
		userMatches, err = r.findSearchUserMatches(ctx, search, tenantID, userID)
		if err != nil {
			return nil, 0, err
		}
	}

	conditions, args := adminCallLogListConditions(search, tenantID, userID, startTimestamp, endTimestamp, remoteMatches, userMatches)
	if len(conditions) > 0 {
		query = query.Where(strings.Join(conditions, " AND "), args...)
	}
	query = query.Session(&gorm.Session{})

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if total == 0 && adminCallLogIsPhoneLikeSearch(search) {
		// No whole number matches: look for calls with a number that contains these digits.
		conditions, args := adminCallLogListConditions("", tenantID, userID, startTimestamp, endTimestamp, nil, nil)
		partial, partialArgs := adminCallLogPartialNumberCondition(search)
		query = r.db.WithContext(ctx).Model(&models.CloudCallLog{}).
			Where(strings.Join(append(conditions, partial), " AND "), append(args, partialArgs...)...).
			Session(&gorm.Session{})
		if err := query.Count(&total).Error; err != nil {
			return nil, 0, err
		}
	}

	var records []models.CloudCallLog
	if err := query.Order("timestamp DESC, id DESC").Limit(limit).Offset(offset).Find(&records).Error; err != nil {
		return nil, 0, err
	}
	return records, total, nil
}

func (r *adminCallLogRepository) findSearchUserMatches(ctx context.Context, search, tenantID, userID string) ([]uint, error) {
	terms := adminCallLogSearchTermsFor(search)
	if len(terms.Likes) == 0 && len(terms.ExactTokens) == 0 {
		return nil, nil
	}

	query := r.db.WithContext(ctx).Model(&models.User{}).Select("id")
	if tenantID != "" {
		query = query.Where("tenant_id = ?", tenantID)
	}
	if userID != "" {
		query = query.Where("id = ?", userID)
	}

	searchConditions := make([]string, 0, len(terms.Likes)+1)
	searchArgs := make([]any, 0, len(terms.Likes)*4+2)
	if len(terms.ExactTokens) > 0 {
		searchConditions = append(searchConditions, "(phone IN ? OR external_id IN ?)")
		searchArgs = append(searchArgs, terms.ExactTokens, terms.ExactTokens)
	}
	for _, like := range terms.Likes {
		searchConditions = append(searchConditions, "(phone LIKE ? OR display_name LIKE ? OR external_id LIKE ? OR email LIKE ?)")
		searchArgs = append(searchArgs, like, like, like, like)
	}
	query = query.Where(strings.Join(searchConditions, " OR "), searchArgs...)

	var ids []uint
	if err := query.Limit(adminCallLogSearchRemoteMatchLimit).Find(&ids).Error; err != nil {
		return nil, err
	}
	return ids, nil
}

func (r *adminCallLogRepository) findSearchRemoteMatches(ctx context.Context, search, tenantID, userID string) ([]adminCallLogRemoteMatch, error) {
	terms := adminCallLogSearchTermsFor(search)
	if len(terms.Likes) == 0 && len(terms.ExactTokens) == 0 {
		return nil, nil
	}

	var ccmPredicate string
	var ccmArgs []any
	var ccPredicate string
	var ccArgs []any
	if len(terms.ExactTokens) > 0 {
		ccmPredicate, ccmArgs = adminCallLogContactExactPredicate("ccm", terms.ExactTokens)
	} else {
		ccmPredicate, ccmArgs = adminCallLogContactSearchPredicate("ccm", terms.Likes)
		ccPredicate, ccArgs = adminCallLogCloudContactSearchPredicate("cc", terms.Likes)
	}
	scopeConditions := []string{"remote <> ''"}
	scopeArgs := []any{}
	if tenantID != "" {
		scopeConditions = append(scopeConditions, "tenant_id = ?")
		scopeArgs = append(scopeArgs, tenantID)
	}
	if userID != "" {
		scopeConditions = append(scopeConditions, "user_id = ?")
		scopeArgs = append(scopeArgs, userID)
	}

	sql := `
		SELECT tenant_id, user_id, remote
		FROM (
			SELECT ccm.tenant_id, ccm.user_id, ccm.lookup_value COLLATE ` + adminCallLogSearchCollation + ` AS remote
			FROM cloud_contact_mappings ccm
			WHERE ` + ccmPredicate + `
			UNION
			SELECT ccm.tenant_id, ccm.user_id, ccm.contact_external_id COLLATE ` + adminCallLogSearchCollation + ` AS remote
			FROM cloud_contact_mappings ccm
			WHERE ` + ccmPredicate + adminCallLogCloudContactMatchUnionSQL(ccPredicate) + `
		) matched
		WHERE ` + strings.Join(scopeConditions, " AND ") + `
		LIMIT ?
	`
	args := make([]any, 0, len(ccmArgs)*2+len(ccArgs)*2+len(scopeArgs)+3)
	args = append(args, ccmArgs...)
	args = append(args, ccmArgs...)
	if ccPredicate != "" {
		args = append(args, false)
		args = append(args, ccArgs...)
		args = append(args, false)
		args = append(args, ccArgs...)
	}
	args = append(args, scopeArgs...)
	args = append(args, adminCallLogSearchRemoteMatchLimit)

	var matches []adminCallLogRemoteMatch
	if err := r.db.WithContext(ctx).Raw(sql, args...).Scan(&matches).Error; err != nil {
		return nil, err
	}
	return matches, nil
}

func adminCallLogCloudContactMatchUnionSQL(predicate string) string {
	if predicate == "" {
		return ""
	}
	return `
			UNION
			SELECT cc.tenant_id, cc.user_id, cc.contact_external_id COLLATE ` + adminCallLogSearchCollation + ` AS remote
			FROM cloud_contacts cc
			WHERE cc.is_deleted = ? AND (` + predicate + `)
			UNION
			SELECT cc.tenant_id, cc.user_id, cc.phone COLLATE ` + adminCallLogSearchCollation + ` AS remote
			FROM cloud_contacts cc
			WHERE cc.is_deleted = ? AND (` + predicate + `)`
}

func adminCallLogParticipantConditions(from, to, tenantID, userID string, startTimestamp, endTimestamp int64) ([]string, []any, bool) {
	from = strings.TrimSpace(from)
	to = strings.TrimSpace(to)
	tenantID = strings.TrimSpace(tenantID)
	userID = strings.TrimSpace(userID)
	if from == "" && to == "" {
		return nil, nil, false
	}

	conditions := []string{"is_deleted = ?"}
	args := []any{false}
	if from != "" {
		condition, conditionArgs := adminCallLogParticipantFieldCondition(from, "from_user", "caller_external_id", "caller_phone")
		conditions = append(conditions, condition)
		args = append(args, conditionArgs...)
	}
	if to != "" {
		condition, conditionArgs := adminCallLogParticipantFieldCondition(to, "to_user", "callee_external_id", "callee_phone")
		conditions = append(conditions, condition)
		args = append(args, conditionArgs...)
	}
	if tenantID != "" {
		conditions = append(conditions, "tenant_id = ?")
		args = append(args, tenantID)
	}
	if userID != "" {
		conditions = append(conditions, "user_id = ?")
		args = append(args, userID)
	}
	if startTimestamp > 0 {
		conditions = append(conditions, "timestamp >= ?")
		args = append(args, time.Unix(startTimestamp, 0))
	}
	if endTimestamp > 0 {
		conditions = append(conditions, "timestamp <= ?")
		args = append(args, time.Unix(endTimestamp, 0))
	}
	return conditions, args, true
}

func adminCallLogParticipantFieldCondition(value, legacyColumn, externalColumn, phoneColumn string) (string, []any) {
	tokens := adminCallLogSearchTermsFor(value).ExactTokens
	if len(tokens) == 0 {
		tokens = []string{strings.TrimSpace(value)}
	}
	condition := "(" + legacyColumn + " IN ? OR " + externalColumn + " IN ? OR " + phoneColumn + " IN ?)"
	return condition, []any{tokens, tokens, tokens}
}

func (r *adminCallLogRepository) ListByParticipants(ctx context.Context, page, limit int, from, to, tenantID, userID string, startTimestamp, endTimestamp int64) ([]models.CloudCallLog, int64, error) {
	offset := (page - 1) * limit
	conditions, args, ok := adminCallLogParticipantConditions(from, to, tenantID, userID, startTimestamp, endTimestamp)
	if !ok {
		return []models.CloudCallLog{}, 0, nil
	}

	query := r.db.WithContext(ctx).Model(&models.CloudCallLog{}).Where(strings.Join(conditions, " AND "), args...)

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var records []models.CloudCallLog
	if err := query.Order("timestamp DESC, id DESC").Limit(limit).Offset(offset).Find(&records).Error; err != nil {
		return nil, 0, err
	}
	return records, total, nil
}

func adminCallLogContactKey(tenantID, userID uint, externalID string) string {
	return strings.Join([]string{
		strings.TrimSpace(strconv.FormatUint(uint64(tenantID), 10)),
		strings.TrimSpace(strconv.FormatUint(uint64(userID), 10)),
		strings.TrimSpace(externalID),
	}, ":")
}

func AdminCallLogContactLookupKey(tenantID, userID uint, externalID string) string {
	return adminCallLogContactKey(tenantID, userID, externalID)
}

func adminCallLogContactExternalIDs(log models.CloudCallLog) []string {
	remote := strings.TrimSpace(log.Remote)
	if remote == "" {
		return []string{}
	}
	return []string{remote}
}

func (r *adminCallLogRepository) FindContactsForLogs(ctx context.Context, logs []models.CloudCallLog) (map[string]models.CloudContact, error) {
	if len(logs) == 0 {
		return map[string]models.CloudContact{}, nil
	}

	externalIDSet := map[string]bool{}
	for _, log := range logs {
		for _, externalID := range adminCallLogContactExternalIDs(log) {
			externalIDSet[externalID] = true
		}
	}
	if len(externalIDSet) == 0 {
		return map[string]models.CloudContact{}, nil
	}

	externalIDs := make([]string, 0, len(externalIDSet))
	for externalID := range externalIDSet {
		externalIDs = append(externalIDs, externalID)
	}

	var contacts []models.CloudContact
	if err := r.db.WithContext(ctx).
		Where("is_deleted = ? AND (contact_external_id IN ? OR phone IN ?)", false, externalIDs, externalIDs).
		Find(&contacts).Error; err != nil {
		return nil, err
	}

	var mappings []models.CloudContactMapping
	if err := r.db.WithContext(ctx).
		Preload("Contact").
		Where("lookup_value IN ?", externalIDs).
		Find(&mappings).Error; err != nil {
		return nil, err
	}

	return mapAdminCallLogContactsByMappings(contacts, mappings), nil
}

func mapAdminCallLogContactsByMappings(contacts []models.CloudContact, mappings []models.CloudContactMapping) map[string]models.CloudContact {
	result := make(map[string]models.CloudContact, len(contacts)+len(mappings))
	for _, mapping := range mappings {
		contact := mapping.Contact
		if contact.ID == 0 || contact.IsDeleted || !isCloudContactIdentifier(&contact, mapping.LookupValue) {
			continue
		}
		result[adminCallLogContactKey(mapping.TenantID, mapping.UserID, mapping.LookupValue)] = contact
		result[adminCallLogContactKey(contact.TenantID, contact.UserID, contact.ContactExternalID)] = contact
		if strings.TrimSpace(contact.Phone) != "" {
			result[adminCallLogContactKey(contact.TenantID, contact.UserID, contact.Phone)] = contact
		}
	}
	// Last, so that a contact with this ID comes before one that lists it as its duplicate.
	for _, contact := range contacts {
		if contact.IsDeleted {
			continue
		}
		result[adminCallLogContactKey(contact.TenantID, contact.UserID, contact.ContactExternalID)] = contact
		if strings.TrimSpace(contact.Phone) != "" {
			result[adminCallLogContactKey(contact.TenantID, contact.UserID, contact.Phone)] = contact
		}
	}
	return result
}

func (r *adminCallLogRepository) FindUsersForLogs(ctx context.Context, logs []models.CloudCallLog) (map[uint]models.User, error) {
	if len(logs) == 0 {
		return map[uint]models.User{}, nil
	}
	userIDSet := map[uint]bool{}
	for _, log := range logs {
		if log.UserID != 0 {
			userIDSet[log.UserID] = true
		}
	}
	if len(userIDSet) == 0 {
		return map[uint]models.User{}, nil
	}
	userIDs := make([]uint, 0, len(userIDSet))
	for userID := range userIDSet {
		userIDs = append(userIDs, userID)
	}

	var users []models.User
	if err := r.db.WithContext(ctx).Where("id IN ?", userIDs).Find(&users).Error; err != nil {
		return nil, err
	}
	result := make(map[uint]models.User, len(users))
	for _, user := range users {
		result[user.ID] = user
	}
	return result, nil
}

func (r *adminCallLogRepository) Get(ctx context.Context, id string, tenantID *uint, userID uint) (*models.CloudCallLog, error) {
	var record models.CloudCallLog
	query := r.db.WithContext(ctx).Where("call_id = ?", id)
	if tenantID != nil {
		query = query.Where("tenant_id = ?", *tenantID)
	}
	if userID != 0 {
		query = query.Where("user_id = ?", userID)
	}
	if err := query.First(&record).Error; err != nil {
		return nil, err
	}
	return &record, nil
}

func (r *adminCallLogRepository) Delete(ctx context.Context, id string, tenantID, userID uint) error {
	return r.db.WithContext(ctx).Where("call_id = ? AND tenant_id = ? AND user_id = ?", id, tenantID, userID).Delete(&models.CloudCallLog{}).Error
}
