package models

import (
	"encoding/json"
	"testing"
)

func TestCleanFlowConfig(t *testing.T) {
	inNode := func(data string) string {
		return `{"workflowGraph":{"nodes":[{"id":"start"},{"id":"call","data":` + data + `}],"edges":[]}}`
	}
	for _, c := range []struct{ name, config, want string }{
		{"root and node, the rest as written",
			`{"actionId":"act_1","webhookUrl":"https://a.example/?a=1&b=<2>","token":"typed","contextCount":12345678901234567890, "note" : "\u00e9\/\u2028",` +
				`"workflowGraph":{"nodes":[{"id":"start"},{"id":"call","data":{"actionId":"act_2","method":"POST","label":"token"}},{"id":"x","data":{"token":""}}],"edges":[]}}`,
			`{"actionId":"act_1","contextCount":12345678901234567890,"note":"\u00e9\/\u2028",` +
				`"workflowGraph":{"nodes":[{"id":"start"},{"id":"call","data":{"actionId":"act_2","label":"token"}},{"id":"x","data":{}}],"edges":[]}}`},
		{"every replaced field", `{"webhookUrl":"u","method":"GET","credentialId":"c","token":"t","manualToken":"m","actionId":"a"}`, `{"actionId":"a"}`},
		{"repeated", `{"token":"typed","a":1,"token":""}`, `{"a":1}`},
		{"repeated in a node", inNode(`{"token":"typed","a":1,"token":null}`), inNode(`{"a":1}`)},
		{"repeated parents", `{"workflowGraph":{"nodes":[{"data":{"token":"typed"}}]},"workflowGraph":{}}`,
			`{"workflowGraph":{"nodes":[{"data":{}}]},"workflowGraph":{}}`},
		{"escaped name", `{"\u0074oken":"typed","\u0061":1}`, `{"\u0061":1}`},
		{"empty and other types", `{"token":1,"webhookUrl":null,"method":"","a":1}`, `{"a":1}`},
	} {
		got, changed := CleanFlowConfig(c.config)
		if !changed || got != c.want || !json.Valid([]byte(got)) {
			t.Errorf("%s: got %s, %v", c.name, got, changed)
		}
		if again, changed := CleanFlowConfig(got); changed || again != got {
			t.Errorf("%s: a cleaned config must stay as it is, got %s", c.name, again)
		}
	}

	for _, other := range []string{"", "reply", "null", "[1]", `{"a": 1}`, `{broken`, `{"token":"x"} {"b":1}`, `{"token":"x"}}`, `{"token":"x"}]`,
		`{"Token":"kept"}`,
		`{"workflowGraph":{"nodes":[null,1,{"data":null},{"data":[{"token":"kept"}]}]}}`, `{"workflowGraph":[],"nodes":{}}`,
		`{"contactFilters":{"token":"kept"}}`} {
		if got, changed := CleanFlowConfig(other); changed || got != other {
			t.Errorf("CleanFlowConfig(%q) = %q, %v", other, got, changed)
		}
	}
}
