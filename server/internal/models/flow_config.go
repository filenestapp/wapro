package models

import (
	"bytes"
	"encoding/json"
	"strconv"
	"strings"
	"sync/atomic"
)

var cleanStoredFlows atomic.Bool

// SetCleanStoredFlows turns CleanFlowConfig on for every flow that is saved or read. It is off by
// default: panels from before #241 take the server's copy over their own in some cases (a newer
// version, a flow without a version, a new sign-in), so most users must have the newer panel first.
func SetCleanStoredFlows(on bool) { cleanStoredFlows.Store(on) }

// jsonMember is one member of a JSON object, exactly as it was written.
type jsonMember struct {
	name  string // decoded
	raw   []byte // as written, with its quotes
	value json.RawMessage
}

// CleanFlowConfig returns a flow's settings without the token fields that belong only on the device
// where they were typed, and whether there were any. The panel does the same before an upload
// (extension/src/utils/actionSecrets.ts). Everything else stays as it was written, and anything that
// is not such a config is returned unchanged.
func CleanFlowConfig(config string) (string, bool) {
	if !strings.HasPrefix(strings.TrimSpace(config), "{") || !json.Valid([]byte(config)) {
		return config, false
	}
	cleaned, found := cleanSettings([]byte(config))
	cleaned, inGraph := editMembers(cleaned, "workflowGraph", func(graph json.RawMessage) (json.RawMessage, bool) {
		return editMembers(graph, "nodes", func(nodes json.RawMessage) (json.RawMessage, bool) {
			return editItems(nodes, func(node json.RawMessage) (json.RawMessage, bool) {
				return editMembers(node, "data", cleanSettings)
			})
		})
	})
	if !found && !inGraph {
		return config, false
	}
	return string(cleaned), true
}

// cleanSettings drops the device-only fields where they hold something. A name can be written more
// than once, so all of its members go together.
func cleanSettings(settings json.RawMessage) (json.RawMessage, bool) {
	members := objectMembers(settings)
	filled := map[string]bool{}
	for _, member := range members {
		if (member.name == "token" || member.name == "manualToken") && !isEmptyJSON(member.value) {
			filled[member.name] = true
		}
	}
	if len(filled) == 0 {
		return settings, false
	}
	kept := members[:0]
	for _, member := range members {
		if !filled[member.name] {
			kept = append(kept, member)
		}
	}
	return joinMembers(kept), true
}

// isEmptyJSON reports the values that JavaScript, and so the panel, takes as not set.
func isEmptyJSON(value json.RawMessage) bool {
	switch string(value) {
	case "null", "false", `""`:
		return true
	}
	number, err := strconv.ParseFloat(string(value), 64)
	return err == nil && number == 0
}

type editJSON func(json.RawMessage) (json.RawMessage, bool)

// editMembers applies edit to every member called name, if value is an object.
func editMembers(value json.RawMessage, name string, edit editJSON) (json.RawMessage, bool) {
	members := objectMembers(value)
	changed := false
	for i := range members {
		if members[i].name != name {
			continue
		}
		if next, ok := edit(members[i].value); ok {
			members[i].value, changed = next, true
		}
	}
	if !changed {
		return value, false
	}
	return joinMembers(members), true
}

// editItems applies edit to every item, if value is an array.
func editItems(value json.RawMessage, edit editJSON) (json.RawMessage, bool) {
	var items []json.RawMessage
	if json.Unmarshal(value, &items) != nil {
		return value, false
	}
	changed := false
	for i := range items {
		if next, ok := edit(items[i]); ok {
			items[i], changed = next, true
		}
	}
	if !changed {
		return value, false
	}
	parts := make([][]byte, len(items))
	for i, item := range items {
		parts[i] = item
	}
	return wrapJSON('[', parts, ']'), true
}

// objectMembers lists the members of a JSON object in order, repeated names included. It returns
// nothing for any other value.
func objectMembers(value json.RawMessage) []jsonMember {
	decoder := json.NewDecoder(bytes.NewReader(value))
	if start, err := decoder.Token(); err != nil || start != json.Delim('{') {
		return nil
	}
	var members []jsonMember
	for decoder.More() {
		from := decoder.InputOffset()
		name, err := decoder.Token()
		if err != nil {
			return nil
		}
		member := jsonMember{raw: bytes.TrimLeft(value[from:decoder.InputOffset()], ", \t\r\n")}
		member.name, _ = name.(string)
		if err := decoder.Decode(&member.value); err != nil {
			return nil
		}
		members = append(members, member)
	}
	return members
}

func joinMembers(members []jsonMember) json.RawMessage {
	parts := make([][]byte, len(members))
	for i, member := range members {
		parts[i] = append(append(append([]byte{}, member.raw...), ':'), member.value...)
	}
	return wrapJSON('{', parts, '}')
}

func wrapJSON(open byte, parts [][]byte, end byte) json.RawMessage {
	return append(append([]byte{open}, bytes.Join(parts, []byte(","))...), end)
}
