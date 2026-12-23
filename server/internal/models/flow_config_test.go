package models

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestCleanFlowConfig(t *testing.T) {
	const flow = `{"webhookUrl":"https://a.example/?a=1&b=<2>","token":"typed","contextCount":12345678901234567890,` +
		`"workflowGraph":{"nodes":[{"id":"start"},{"id":"call","data":{"token":"typed","label":"token"}},{"id":"x","data":{"token":""}}],"edges":[]}}`
	const want = `{"webhookUrl":"https://a.example/?a=1&b=<2>","contextCount":12345678901234567890,` +
		`"workflowGraph":{"nodes":[{"id":"start"},{"id":"call","data":{"label":"token"}},{"id":"x","data":{"token":""}}],"edges":[]}}`

	got, changed := CleanFlowConfig(flow)
	var gotJSON, wantJSON interface{}
	if err := json.Unmarshal([]byte(got), &gotJSON); err != nil {
		t.Fatal(err)
	}
	_ = json.Unmarshal([]byte(want), &wantJSON)
	if !changed || !reflect.DeepEqual(gotJSON, wantJSON) {
		t.Fatalf("got %s", got)
	}
	if again, changed := CleanFlowConfig(got); changed || again != got {
		t.Fatal("a cleaned config must stay as it is")
	}

	for _, other := range []string{"", "reply", "null", "[1]", `{"a": 1}`, `{broken`, `{"token":"x"} {"b":1}`, `{"token":null}`,
		`{"workflowGraph":{"nodes":[null,1,{"data":null}]}}`, `{"contactFilters":{"token":"kept"}}`} {
		if got, changed := CleanFlowConfig(other); changed || got != other {
			t.Fatalf("CleanFlowConfig(%q) = %q, %v", other, got, changed)
		}
	}
}
