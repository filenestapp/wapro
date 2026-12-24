package extension

import "encoding/json"

// readSyncRecords reads each record of an upload on its own, so that one unreadable record does not
// stop the others. It returns the IDs of the unreadable ones, "" for a record without a readable ID.
func readSyncRecords[T any](records []json.RawMessage) ([]T, []string) {
	readable, rejected := make([]T, 0, len(records)), make([]string, 0)
	for _, raw := range records {
		var record T
		if err := json.Unmarshal(raw, &record); err != nil {
			var name struct {
				ID string `json:"id"`
			}
			_ = json.Unmarshal(raw, &name)
			rejected = append(rejected, name.ID)
			continue
		}
		readable = append(readable, record)
	}
	return readable, rejected
}
