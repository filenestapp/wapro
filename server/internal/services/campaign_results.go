package services

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"gorm.io/datatypes"
)

// sendUnconfirmed is the error of a message that WhatsApp got without answering. It may have arrived.
const sendUnconfirmed = "SEND_UNCONFIRMED"

const maxCampaignResultsBytes = 16 << 20
const maxMergedCampaignResultsBytes = 32 << 20

// ErrCampaignResults reports results that do not have the form of a campaign's results or do not fit to the stored ones.
var ErrCampaignResults = errors.New("the results do not fit to the campaign")

// campaignResults are the messages of a campaign. A CSV campaign has rows, whose order matters because two of them can
// have the same recipient. Any other campaign has a list for each recipient, with one entry for each message.
type campaignResults struct {
	rows        []CampaignContactResult
	byRecipient CampaignContactResultMap
	indexed     bool
}

func (r campaignResults) empty() bool { return len(r.rows) == 0 && len(r.byRecipient) == 0 }

func (r campaignResults) isCSV() bool {
	return slices.ContainsFunc(r.rows, func(row CampaignContactResult) bool {
		return row.CsvMessageType != "" || (len(row.Placeholders) > 0 && string(row.Placeholders) != "null")
	})
}

func (r campaignResults) all() []CampaignContactResult {
	if r.byRecipient == nil {
		return r.rows
	}
	return convertMapToArray(r.byRecipient)
}

func (r campaignResults) encode() (datatypes.JSON, error) {
	if r.byRecipient != nil {
		return json.Marshal(r.byRecipient)
	}
	if r.rows == nil {
		return datatypes.JSON("[]"), nil
	}
	return json.Marshal(r.rows)
}

func (r campaignResults) count() (success, failed int) {
	for _, result := range r.all() {
		switch result.Status {
		case "success", "sent":
			success++
		case "failed":
			failed++
		}
	}
	return success, failed
}

// started reports whether a message was handed to WhatsApp or used up.
func (r campaignResults) started() bool {
	return slices.ContainsFunc(r.all(), func(result CampaignContactResult) bool { return resultRank(result) > 0 })
}

func decodeCampaignResults(raw []byte) (campaignResults, error) {
	var results campaignResults
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || string(raw) == "null" {
		return results, nil
	}
	var err error
	if raw[0] == '{' {
		err = json.Unmarshal(raw, &results.byRecipient)
	} else {
		err = json.Unmarshal(raw, &results.rows)
	}
	if err != nil {
		return campaignResults{}, fmt.Errorf("%w: %v", ErrCampaignResults, err)
	}
	return results, nil
}

// parseCampaignResults reads the results that a device sends. Nothing is left out: a missing row would move the others.
func parseCampaignResults(raw []byte) (campaignResults, error) {
	results, err := decodeCampaignResults(raw)
	if err != nil {
		return results, err
	}
	seen := make(map[string]bool, len(results.byRecipient))
	for key, entries := range results.byRecipient {
		normalized := recipientKey(key)
		if seen[normalized] {
			return campaignResults{}, fmt.Errorf("%w: repeated recipient key", ErrCampaignResults)
		}
		seen[normalized] = true
		for _, entry := range entries {
			if entry.ContactID != "" && recipientKey(entry.ContactID) != normalized {
				return campaignResults{}, ErrCampaignResults
			}
		}
		if key == "" {
			return campaignResults{}, fmt.Errorf("%w: a recipient has no ID", ErrCampaignResults)
		}
	}
	for _, row := range results.rows {
		if row.ContactID == "" {
			return campaignResults{}, fmt.Errorf("%w: a row has no recipient", ErrCampaignResults)
		}
	}
	for _, result := range results.all() {
		if result.ResultIndex != nil {
			results.indexed = true
		}
		if !slices.Contains([]string{"pending", "sent", "success", "failed"}, result.Status) {
			return campaignResults{}, fmt.Errorf("%w: unknown status %q", ErrCampaignResults, result.Status)
		}
	}
	return results, nil
}

// resultRank orders how much is known about a message. A report never takes knowledge away, so it cannot make a message
// wait again that was sent or that may have arrived.
func resultRank(result CampaignContactResult) int {
	switch {
	case result.Status == "success" || result.Status == "sent":
		return 3
	case result.Status == "failed" && result.Error == sendUnconfirmed:
		return 1
	case result.Status == "failed":
		return 2
	default:
		return 0
	}
}

func mergeResult(stored, reported CampaignContactResult) CampaignContactResult {
	if resultRank(reported) < resultRank(stored) {
		return stored
	}
	merged := reported
	if merged.Status == "failed" && merged.Error == "" {
		merged.Error = stored.Error
	}
	if merged.ContactID == "" {
		merged.ContactID = stored.ContactID
	}
	if len(merged.Placeholders) == 0 || string(merged.Placeholders) == "null" {
		merged.Placeholders = stored.Placeholders
	}
	if merged.CsvMessageType == "" {
		merged.CsvMessageType = stored.CsvMessageType
	}
	if merged.MessageContent == nil {
		merged.MessageContent = stored.MessageContent
	}
	if merged.Content == nil {
		merged.Content = stored.Content
	}
	if merged.MediaIndex == nil {
		merged.MediaIndex = stored.MediaIndex
	}
	if merged.SentAt == nil {
		merged.SentAt = stored.SentAt
	}
	if merged.MessageID == "" {
		merged.MessageID = stored.MessageID
	}
	acks := []string{"", "failed", "sent", "delivered", "read"}
	if slices.Index(acks, merged.AckStatus) < slices.Index(acks, stored.AckStatus) {
		merged.AckStatus, merged.AckTimestamp = stored.AckStatus, stored.AckTimestamp
	}
	if merged.AckStatus == stored.AckStatus && merged.AckTimestamp == nil {
		merged.AckTimestamp = stored.AckTimestamp
	}
	return merged
}

func mergeEntries(stored, reported []CampaignContactResult) []CampaignContactResult {
	merged := slices.Clone(stored)
	for i, result := range reported {
		if i < len(merged) {
			merged[i] = mergeResult(merged[i], result)
		} else {
			merged = append(merged, result)
		}
	}
	return merged
}

// recipientKey is the key that the clients use for a recipient.
func recipientKey(contactID string) string { return strings.Replace(contactID, ".", "_$_", 1) }

func (r campaignResults) grouped() CampaignContactResultMap {
	groups := CampaignContactResultMap{}
	for _, row := range r.rows {
		key := recipientKey(row.ContactID)
		groups[key] = append(groups[key], row)
	}
	for id, entries := range r.byRecipient {
		groups[recipientKey(id)] = append(groups[recipientKey(id)], entries...)
	}
	return groups
}

// A partial report addresses the original array positions, including repeated CSV recipients.
func mergeIndexedEntries(stored, changes []CampaignContactResult) ([]CampaignContactResult, error) {
	merged := slices.Clone(stored)
	seen := make(map[int]bool, len(changes))
	for _, change := range changes {
		if change.ResultIndex == nil {
			return nil, ErrCampaignResults
		}
		i := *change.ResultIndex
		if i < 0 || i >= len(stored) || seen[i] {
			return nil, ErrCampaignResults
		}
		if change.ContactID != "" && stored[i].ContactID != "" && recipientKey(change.ContactID) != recipientKey(stored[i].ContactID) {
			return nil, ErrCampaignResults
		}
		seen[i] = true
		change.ResultIndex = nil
		merged[i] = mergeResult(stored[i], change)
	}
	return merged, nil
}

func mergeCampaignResults(stored, reported campaignResults) (campaignResults, error) {
	if reported.empty() {
		return stored, nil
	}
	var groups CampaignContactResultMap
	if reported.byRecipient != nil {
		groups = stored.grouped()
		for key, entries := range reported.byRecipient {
			if len(entries) == 0 && len(groups[recipientKey(key)]) == 0 {
				return campaignResults{}, ErrCampaignResults
			}
		}
	}
	if reported.indexed {
		if reported.rows != nil {
			rows, err := mergeIndexedEntries(stored.rows, reported.rows)
			return campaignResults{rows: rows}, err
		}
		if stored.isCSV() {
			return campaignResults{}, ErrCampaignResults
		}
		for key, entries := range reported.byRecipient {
			id := recipientKey(key)
			merged, err := mergeIndexedEntries(groups[id], entries)
			if err != nil {
				return campaignResults{}, err
			}
			groups[id] = merged
		}
		return campaignResults{byRecipient: groups}, nil
	}
	if stored.empty() {
		return reported, nil
	}
	sameRows := len(stored.rows) > 0 && slices.EqualFunc(stored.rows, reported.rows, func(a, b CampaignContactResult) bool {
		return a.ContactID == b.ContactID
	})
	if sameRows {
		return campaignResults{rows: mergeEntries(stored.rows, reported.rows)}, nil
	}
	if stored.isCSV() || reported.isCSV() {
		return campaignResults{}, fmt.Errorf("%w: the rows are not the same", ErrCampaignResults)
	}
	if groups == nil {
		groups = stored.grouped()
	}
	for key, entries := range reported.grouped() {
		groups[key] = mergeEntries(groups[key], entries)
	}
	return campaignResults{byRecipient: groups}, nil
}
