package services

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"
)

func mergedResults(t *testing.T, stored, reported string) (string, error) {
	t.Helper()
	before, err := parseCampaignResults([]byte(stored))
	if err != nil {
		t.Fatal(err)
	}
	after, err := parseCampaignResults([]byte(reported))
	if err != nil {
		t.Fatal(err)
	}
	merged, err := mergeCampaignResults(before, after)
	if err != nil {
		return "", err
	}
	raw, err := merged.encode()
	if err != nil {
		t.Fatal(err)
	}
	return string(raw), nil
}

func sameJSON(t *testing.T, got, want string) {
	t.Helper()
	var a, b any
	if json.Unmarshal([]byte(got), &a) != nil || json.Unmarshal([]byte(want), &b) != nil || !reflect.DeepEqual(a, b) {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
}

func TestMergeCampaignResults(t *testing.T) {
	const unconfirmed = `"status":"failed","error":"SEND_UNCONFIRMED"`
	for name, test := range map[string]struct{ stored, reported, want string }{
		"nothing reported": {`{"a@c_$_us":[{"contactId":"a@c.us","status":"success"}]}`, `null`, `{"a@c_$_us":[{"contactId":"a@c.us","status":"success"}]}`},
		"nothing stored":   {`[]`, `{"a@c_$_us":[{"contactId":"a@c.us","status":"pending"}]}`, `{"a@c_$_us":[{"contactId":"a@c.us","status":"pending"}]}`},
		"a late report takes nothing back": {
			`{"a":[{"contactId":"a","status":"success","ackStatus":"read"},{"contactId":"a",` + unconfirmed + `},{"contactId":"a","status":"failed","error":"no"}]}`,
			`{"a":[{"contactId":"a","status":"success","ackStatus":"sent"},{"contactId":"a","status":"pending"},{"contactId":"a",` + unconfirmed + `}]}`,
			`{"a":[{"contactId":"a","status":"success","ackStatus":"read"},{"contactId":"a",` + unconfirmed + `},{"contactId":"a","status":"failed","error":"no"}]}`},
		"an answer replaces the unknown": {
			`{"a":[{"contactId":"a",` + unconfirmed + `}]}`, `{"a":[{"contactId":"a","status":"success","messageId":"m"}]}`,
			`{"a":[{"contactId":"a","status":"success","messageId":"m"}]}`},
		"rows with the same recipient keep their order": {
			`[{"contactId":"b","status":"pending","placeholders":{},"csvMessageType":"text","messageContent":""},{"contactId":"a","status":"pending","placeholders":{"n":"1"}},{"contactId":"b","status":"pending","placeholders":{"n":"2"}}]`,
			`[{"contactId":"b","status":"success"},{"contactId":"a","status":"pending"},{"contactId":"b","status":"failed","error":"no"}]`,
			`[{"contactId":"b","status":"success","placeholders":{},"csvMessageType":"text","messageContent":""},{"contactId":"a","status":"pending","placeholders":{"n":"1"}},{"contactId":"b","status":"failed","error":"no","placeholders":{"n":"2"}}]`},
		"the list of an older client": {
			`[{"contactId":"b@c.us","status":"success"},{"contactId":"a@c.us","status":"pending"}]`, `{"a@c_$_us":[{"contactId":"a@c.us","status":"success"}]}`,
			`{"b@c_$_us":[{"contactId":"b@c.us","status":"success"}],"a@c_$_us":[{"contactId":"a@c.us","status":"success"}]}`},
	} {
		t.Run(name, func(t *testing.T) {
			got, err := mergedResults(t, test.stored, test.reported)
			if err != nil {
				t.Fatal(err)
			}
			sameJSON(t, got, test.want)
		})
	}
	if _, err := mergedResults(t, `[{"contactId":"a","status":"pending","placeholders":{}},{"contactId":"b","status":"pending","placeholders":{}}]`,
		`[{"contactId":"b","status":"success"},{"contactId":"a","status":"pending"}]`); !errors.Is(err, ErrCampaignResults) {
		t.Fatalf("other rows: %v", err)
	}
	for _, bad := range []string{`"x"`, `[{"status":"pending"}]`, `[{"contactId":"a","status":"maybe"}]`, `{"a":[{"status":"success","sentAt":"yesterday"}]}`, `{"":[]}`} {
		if _, err := parseCampaignResults([]byte(bad)); !errors.Is(err, ErrCampaignResults) {
			t.Errorf("%s: %v", bad, err)
		}
	}
}

func TestCampaignFailureDetail(t *testing.T) {
	stored := CampaignContactResult{Status: "failed", Error: "Unavailable"}
	if got := mergeResult(stored, CampaignContactResult{Status: "failed"}); got.Error != stored.Error {
		t.Fatal("missing failure reason")
	}
}

func TestCampaignIndexedResults(t *testing.T) {
	const rows = `[{"contactId":"a","status":"pending","csvMessageType":"text"},{"contactId":"a","status":"pending","csvMessageType":"text"}]`
	for _, bad := range []string{
		`[{"resultIndex":-1,"contactId":"a","status":"success"}]`,
		`[{"resultIndex":2,"contactId":"a","status":"success"}]`,
		`[{"resultIndex":0,"contactId":"b","status":"success"}]`,
		`[{"resultIndex":0,"contactId":"a","status":"success"},{"resultIndex":0,"contactId":"a","status":"failed"}]`,
		`[{"resultIndex":0,"contactId":"a","status":"success"},{"contactId":"a","status":"failed"}]`,
		`{"a":[{"resultIndex":1,"status":"success"}]}`,
	} {
		if _, err := mergedResults(t, rows, bad); !errors.Is(err, ErrCampaignResults) {
			t.Errorf("unexpected result for %s: %v", bad, err)
		}
	}
	const group = `{"a":[{"contactId":"a","status":"pending"},{"contactId":"a","status":"pending"}]}`
	const partial = `{"a":[{"resultIndex":1,"status":"success"}]}`
	const want = `{"a":[{"contactId":"a","status":"pending"},{"contactId":"a","status":"success"}]}`
	got, err := mergedResults(t, group, partial)
	if err != nil {
		t.Fatal(err)
	}
	sameJSON(t, got, want)
}
