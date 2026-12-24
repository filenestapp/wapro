package integrations

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestSharedActions(t *testing.T) {
	flow := func(action string) string { return `[{"id":"f","name":"Quote","action":` + action + `}]` }
	graph := func(node string) string {
		return flow(`{"workflowGraph":{"nodes":[{"id":"start","type":"start"},` + node + `],"edges":[]}}`)
	}
	text := func(value string) string {
		encoded, _ := json.Marshal(value)
		return string(encoded)
	}
	const label = "Flow 1 (Quote): "
	for _, c := range []struct{ name, flows, plugins, want, failure string }{
		{name: "nothing"},
		{name: "null", flows: `null`, plugins: `null`},
		{name: "settings as object", flows: flow(`{"actionId":"act_1"}`), want: "act_1"},
		{name: "settings as text", flows: flow(text(`{"actionId":"act_1"}`)), want: "act_1"},
		{name: "steps", flows: graph(`{"type":"webhook","data":{"actionId":"act_1"}},{"type":"webhook","data":{"actionId":"act_2"}}`), want: "act_1 act_2"},
		{name: "unused action beside a chart", flows: flow(`{"actionId":"act_1","workflowGraph":{"nodes":[]}}`), want: "act_1"},
		{name: "repeated name", flows: flow(`{"actionId":"act_1","actionId":"act_2"}`), want: "act_1 act_2"},
		{name: "message", flows: flow(`{"customMessage":"See https://example.com","actionId":""}`)},
		{name: "message step", flows: graph(`{"type":"message","data":{"customMessage":"Hi"}}`)},
		{name: "own id of a Flow", flows: `[{"actionId":"quote","action":{"messageTemplateId":"m"}}]`},
		{name: "plugin", plugins: `[{"name":"CRM","actionId":"act_1","syncActionId":"act_2"},{"actionId":"act_3","syncActionId":""}]`, want: "act_1 act_2 act_3"},

		{name: "address", flows: flow(`{"actionId":"act_1","webhookUrl":""}`), failure: label + "action.webhookUrl is not allowed"},
		{name: "address in text", flows: flow(text(`{"actionId":"act_1","token":"x"}`)), failure: label + "action.token is not allowed"},
		{name: "address in a step", flows: graph(`{"type":"webhook","data":{"actionId":"act_1","credentialId":"c"}}`),
			failure: label + "action.workflowGraph.nodes[1].data.credentialId is not allowed"},
		{name: "address beside a step", flows: graph(`{"type":"end","webhookUrl":"x"}`), failure: "nodes[1].webhookUrl is not allowed"},
		{name: "address beside the settings", flows: `[{"token":"x","action":{"actionId":"act_1"}}]`, failure: "Flow 1: token is not allowed"},
		{name: "repeated settings", flows: `[{"action":{"token":"x"},"action":{"actionId":"act_1"}}]`, failure: "Flow 1: action.token is not allowed"},
		{name: "escaped name", flows: flow(`{"actionId":"act_1","\u0074oken":"x"}`), failure: "action.token is not allowed"},
		{name: "other case", flows: flow(`{"actionId":"act_1","WebhookURL":"x"}`), failure: label + "action.WebhookURL is not allowed"},
		{name: "id in another case", flows: flow(`{"ActionId":"act_1"}`), failure: label + "action.ActionId must be written as actionId"},
		{name: "plugin id in another case", plugins: `[{"actionID":"act_1"}]`, failure: "Plugin 1: actionID must be written as actionId"},
		{name: "plugin address", plugins: `[{"name":"CRM","actionId":"act_1","webhookUrl":"x"}]`, failure: "Plugin 1 (CRM): webhookUrl is not allowed"},
		{name: "no action", flows: flow(`{"contextCount":1}`), failure: label + "action needs an actionId"},
		{name: "step without action", flows: graph(`{"type":"webhook"}`), failure: label + "action.workflowGraph.nodes[1] needs an actionId"},
		{name: "plugin without action", plugins: `[{"name":"CRM"}]`, failure: "Plugin 1 (CRM) needs an actionId"},
		{name: "no settings", flows: `[{"id":"f"}]`, failure: "Flow 1: action must hold the settings"},
		{name: "other text", flows: flow(`"https://example.com"`), failure: label + "action must hold the settings"},
		{name: "text twice", flows: flow(text(text(`{"token":"x"}`))), failure: label + "action must hold the settings"},
		{name: "two values", flows: flow(text(`{"actionId":"act_1"} {"token":"x"}`)), failure: label + "action must hold the settings"},
		{name: "chart as text", flows: flow(`{"workflowGraph":"x"}`), failure: label + "action must hold the settings"},
		{name: "id of another type", flows: graph(`{"type":"message","data":{"syncActionId":{"token":"x"}}}`), failure: "data.syncActionId must be a text"},
		{name: "not an object", flows: `["x"]`, failure: "Flow 1 must be a JSON object"},
		{name: "null item", plugins: `[null]`, failure: "Plugin 1 must be a JSON object"},
		{name: "not a list", flows: `{}`, failure: "Flows must be a JSON array"},
	} {
		used, err := sharedActions(json.RawMessage(c.flows), json.RawMessage(c.plugins))
		if c.failure != "" {
			if _, ok := err.(*InputError); !ok || !strings.Contains(err.Error(), c.failure) {
				t.Errorf("%s: got %v, want %q", c.name, err, c.failure)
			}
			continue
		}
		ids := make([]string, len(used))
		for i, action := range used {
			ids[i] = action.id
		}
		if got := strings.Join(ids, " "); err != nil || got != c.want {
			t.Errorf("%s: got %q, %v, want %q", c.name, got, err, c.want)
		}
	}
}
