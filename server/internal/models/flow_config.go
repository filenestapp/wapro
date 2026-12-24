package models

import (
	"bytes"
	"encoding/json"
	"strings"
)

// jsonMember is one member of a JSON object, exactly as it was written.
type jsonMember struct {
	name  string // decoded
	raw   []byte // as written, with its quotes
	value json.RawMessage
}

// replacedFlowFields described a request inside a flow. A step names an integration action instead.
var replacedFlowFields = map[string]bool{
	"webhookUrl": true, "method": true, "credentialId": true, "token": true, "manualToken": true,
}

// ReplacedByAction reports whether a field, in upper or lower case, described a request that an
// integration action describes now.
func ReplacedByAction(field string) bool {
	for name := range replacedFlowFields {
		if strings.EqualFold(field, name) {
			return true
		}
	}
	return false
}

// CleanFlowConfig returns a flow's settings without the fields that its integration action replaced,
// and whether there were any. Everything else stays as it was written, and anything that is not such
// a config is returned unchanged.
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

// cleanSettings drops the replaced fields from the settings of a flow or of one of its steps.
func cleanSettings(settings json.RawMessage) (json.RawMessage, bool) {
	members := objectMembers(settings)
	kept := make([]jsonMember, 0, len(members))
	for _, member := range members {
		if !replacedFlowFields[member.name] {
			kept = append(kept, member)
		}
	}
	if len(kept) == len(members) {
		return settings, false
	}
	return joinMembers(kept), true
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
