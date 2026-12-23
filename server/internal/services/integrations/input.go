package integrations

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

type valueType int

const (
	textValue valueType = iota
	boolValue
	numberValue
	textList
	messageList
)

// inputTypes lists the values an action may send. Nothing else about a chat can leave through one.
var inputTypes = map[string]valueType{
	"contact.id": textValue, "contact.phone": textValue, "contact.name": textValue, "contact.email": textValue,
	"contact.tags": textList, "contact.isGroup": boolValue,
	"message.id": textValue, "message.text": textValue, "message.at": numberValue, "message.fromMe": boolValue,
	"sender.id": textValue, "sender.name": textValue,
	"user.id": textValue, "user.name": textValue,
	"chat.messages": messageList,
}

var placeholder = regexp.MustCompile(`\{\{\s*([A-Za-z.]+)\s*\}\}`)

// place says where in a request a text stands, which decides the values it can hold.
type place int

const (
	inPath place = iota
	inQuery
	inBody
)

// placeholders returns the names used in a text and refuses those that are unknown or do not fit.
func placeholders(text string, at place) ([]string, error) {
	if rest := placeholder.ReplaceAllString(text, ""); strings.Contains(rest, "{{") || strings.Contains(rest, "}}") {
		return nil, invalid("a placeholder is not written as {{name}}")
	}
	var names []string
	for _, match := range placeholder.FindAllStringSubmatch(text, -1) {
		name := match[1]
		kind, known := inputTypes[name]
		if !known {
			return nil, invalid("unknown placeholder {{%s}}", name)
		}
		whole := match[0] == text
		if (kind == textList && at == inPath) || (kind == messageList && !(at == inBody && whole)) {
			return nil, invalid("{{%s}} cannot be used here", name)
		}
		names = append(names, name)
	}
	return names, nil
}

type chatMessage struct {
	FromMe bool        `json:"fromMe"`
	At     json.Number `json:"at,omitempty"`
	Text   string      `json:"text"`
}

// readInput takes the named values from what a client sent and leaves out the rest. Missing, null
// and empty values are left out too.
func readInput(sent map[string]any, names []string) (map[string]any, error) {
	values := map[string]any{}
	for _, name := range names {
		group, field, _ := strings.Cut(name, ".")
		fields, isObject := sent[group].(map[string]any)
		if !isObject {
			if sent[group] != nil {
				return nil, invalid("input.%s must be an object", group)
			}
			continue
		}
		raw := fields[field]
		if raw == nil || raw == "" {
			continue
		}
		value, ok := typed(raw, inputTypes[name])
		if !ok {
			return nil, invalid("input.%s has the wrong type", name)
		}
		values[name] = value
	}
	return values, nil
}

func typed(raw any, kind valueType) (any, bool) {
	switch kind {
	case textValue:
		value, ok := raw.(string)
		return value, ok
	case boolValue:
		value, ok := raw.(bool)
		return value, ok
	case numberValue:
		value, ok := raw.(json.Number)
		return value, ok
	case textList:
		items, ok := raw.([]any)
		texts := make([]string, 0, len(items))
		for _, item := range items {
			text, isText := item.(string)
			ok = ok && isText
			texts = append(texts, text)
		}
		return texts, ok
	default:
		items, ok := raw.([]any)
		messages := make([]chatMessage, 0, len(items))
		for _, item := range items {
			fields, isObject := item.(map[string]any)
			text, hasText := fields["text"].(string)
			fromMe, hasSide := fields["fromMe"].(bool)
			at, hasTime := fields["at"].(json.Number)
			ok = ok && isObject && hasText && hasSide && (hasTime || fields["at"] == nil)
			messages = append(messages, chatMessage{FromMe: fromMe, At: at, Text: text})
		}
		return messages, ok
	}
}

// asText writes a value into a text. List items are joined with commas.
func asText(value any) string {
	if list, ok := value.([]string); ok {
		return strings.Join(list, ",")
	}
	return fmt.Sprint(value)
}

// fill replaces the placeholders of a text. missing names one without a value, if there is any.
func fill(text string, values map[string]any, escape func(string) string) (filled, missing string) {
	filled = placeholder.ReplaceAllStringFunc(text, func(match string) string {
		name := placeholder.FindStringSubmatch(match)[1]
		value, ok := values[name]
		if list, isList := value.([]string); !ok || (isList && len(list) == 0) {
			missing = name
			return ""
		}
		if escape == nil {
			return asText(value)
		}
		return escape(asText(value))
	})
	return filled, missing
}
