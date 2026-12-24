package integrations

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// TeamAction is what the Admin Portal shows of a team action.
type TeamAction struct {
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	Kind           string   `json:"kind"`
	ConnectionName string   `json:"connectionName"`
	Inputs         []string `json:"inputs"`
}

// teamActions reads the actions of a workspace that belong to a team connection.
func (s *Service) teamActions(ctx context.Context, tenantID uint) ([]models.IntegrationAction, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	rows, err := s.repo.ListActions(ctx, tenantID, 0) // no user has the id 0
	if err != nil {
		return nil, err
	}
	team := rows[:0]
	for _, row := range rows {
		if row.Connection != nil && row.Connection.Team() {
			team = append(team, row)
		}
	}
	return team, nil
}

// TeamActions lists the team actions of a workspace.
func (s *Service) TeamActions(ctx context.Context, tenantID uint) ([]TeamAction, error) {
	rows, err := s.teamActions(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	views := make([]TeamAction, 0, len(rows))
	for i := range rows {
		_, inputs, err := storedAction(&rows[i])
		if err != nil {
			// One damaged row must not hide the others.
			logger.Error("Integration: action left out of the list", map[string]interface{}{"actionId": rows[i].ID})
			continue
		}
		views = append(views, TeamAction{ID: rows[i].ID, Name: rows[i].Name, Kind: rows[i].Kind,
			ConnectionName: rows[i].Connection.Name, Inputs: inputs})
	}
	return views, nil
}

// CheckShared refuses Flows and plugins that a workspace cannot share: each request has to be a team
// action of that workspace. The workspace 0 stands for the settings of all workspaces and has none.
func (s *Service) CheckShared(ctx context.Context, tenantID uint, flows, plugins json.RawMessage) error {
	used, err := sharedActions(flows, plugins)
	if err != nil || len(used) == 0 {
		return err
	}
	if tenantID == 0 {
		return invalid("%s: the global settings have no team actions, share it in the settings of a workspace", used[0].place)
	}
	rows, err := s.teamActions(ctx, tenantID)
	if err != nil {
		return err
	}
	known := make(map[string]bool, len(rows))
	for _, row := range rows {
		known[row.ID] = true
	}
	for _, action := range used {
		if !known[action.id] {
			return invalid("%s is not a team action of this workspace", action.place)
		}
	}
	return nil
}

type usedAction struct{ id, place string }

// sharedActions returns the actions that shared Flows and plugins name.
func sharedActions(flows, plugins json.RawMessage) ([]usedAction, error) {
	var used []usedAction
	flowItems, err := sharedItems("Flow", flows)
	if err != nil {
		return nil, err
	}
	for _, item := range flowItems {
		actions, err := item.flowActions()
		if err != nil {
			return nil, err
		}
		used = append(used, actions...)
	}
	pluginItems, err := sharedItems("Plugin", plugins)
	if err != nil {
		return nil, err
	}
	for _, item := range pluginItems {
		actions, err := namedActions(item.label, "", item.raw)
		if err != nil {
			return nil, err
		}
		var plugin struct{ ActionID string }
		if json.Unmarshal(item.raw, &plugin) != nil || plugin.ActionID == "" {
			return nil, invalid("%s needs an actionId", item.label)
		}
		used = append(used, actions...)
	}
	return used, nil
}

// sharedItem is a Flow or plugin with the text that names it in a message.
type sharedItem struct {
	label string
	raw   json.RawMessage
}

func sharedItems(kind string, raw json.RawMessage) ([]sharedItem, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	var list []json.RawMessage
	if json.Unmarshal(raw, &list) != nil {
		return nil, invalid("%ss must be a JSON array", kind)
	}
	items := make([]sharedItem, len(list))
	for i, value := range list {
		label := fmt.Sprintf("%s %d", kind, i+1)
		var fields map[string]json.RawMessage
		if json.Unmarshal(value, &fields) != nil || fields == nil {
			return nil, invalid("%s must be a JSON object", label)
		}
		var name string
		if json.Unmarshal(fields["name"], &name) == nil && name != "" && utf8.RuneCountInString(name) <= 100 {
			label = fmt.Sprintf("%s (%s)", label, name)
		}
		items[i] = sharedItem{label: label, raw: value}
	}
	return items, nil
}

// flowSettings are the parts of a Flow's settings that decide whether it runs an action.
type flowSettings struct {
	ActionID          string
	CustomMessage     any
	MessageTemplateID any
	WorkflowGraph     *struct {
		Nodes []struct {
			Type string
			Data *struct{ ActionID string }
		}
	}
}

// flowActions checks a Flow. Its settings are an object or, as clients store them, the text of one.
func (item sharedItem) flowActions() ([]usedAction, error) {
	var flow map[string]json.RawMessage
	if err := json.Unmarshal(item.raw, &flow); err != nil {
		return nil, invalid("%s must be a JSON object", item.label)
	}
	settings := flow["action"]
	var text string
	if json.Unmarshal(settings, &text) == nil {
		settings = json.RawMessage(text)
	}
	var parsed *flowSettings
	if json.Unmarshal(settings, &parsed) != nil || parsed == nil {
		return nil, invalid("%s: action must hold the settings of the Flow", item.label)
	}
	// The rest of the Flow is only checked for replaced fields: its own actionId is another name for
	// its id.
	if _, err := namedActions(item.label, "", item.raw); err != nil {
		return nil, err
	}
	used, err := namedActions(item.label, "action", settings)
	if err != nil {
		return nil, err
	}
	switch {
	case parsed.WorkflowGraph != nil:
		for i, node := range parsed.WorkflowGraph.Nodes {
			if node.Type == "webhook" && (node.Data == nil || node.Data.ActionID == "") {
				return nil, invalid("%s: action.workflowGraph.nodes[%d] needs an actionId", item.label, i)
			}
		}
	case !filled(parsed.CustomMessage) && !filled(parsed.MessageTemplateID) && parsed.ActionID == "":
		return nil, invalid("%s: action needs an actionId", item.label)
	}
	return used, nil
}

func filled(value any) bool { return value != nil && value != "" }

// namedActions lists the actions that a value names at any depth. It refuses the fields that
// described a request before actions existed.
func namedActions(label, path string, value json.RawMessage) ([]usedAction, error) {
	reader := settingsReader{label: label, decoder: json.NewDecoder(bytes.NewReader(value))}
	if err := reader.read("", path); err != nil {
		var input *InputError
		if errors.As(err, &input) {
			return nil, err
		}
		return nil, invalid("%s is not valid JSON", label)
	}
	return reader.used, nil
}

// settingsReader goes through a value token by token, so that it also sees repeated names.
type settingsReader struct {
	label   string
	decoder *json.Decoder
	used    []usedAction
}

func (r *settingsReader) read(name, path string) error {
	token, err := r.decoder.Token()
	if err != nil {
		return err
	}
	if name == "actionId" || name == "syncActionId" {
		id, isText := token.(string)
		if !isText && token != nil {
			return invalid("%s: %s must be a text", r.label, path)
		}
		if id != "" {
			r.used = append(r.used, usedAction{id: id, place: r.label + ": " + path})
		}
		return nil
	}
	open, isDelim := token.(json.Delim)
	if !isDelim {
		return nil
	}
	for i := 0; r.decoder.More(); i++ {
		if open == '[' {
			if err := r.read("", fmt.Sprintf("%s[%d]", path, i)); err != nil {
				return err
			}
			continue
		}
		key, err := r.decoder.Token()
		if err != nil {
			return err
		}
		member := key.(string)
		next := member
		if path != "" {
			next = path + "." + member
		}
		for _, name := range []string{"actionId", "syncActionId"} {
			if member != name && strings.EqualFold(member, name) {
				return invalid("%s: %s must be written as %s", r.label, next, name)
			}
		}
		if models.ReplacedByAction(member) {
			return invalid("%s: %s is not allowed, name a team action with actionId instead", r.label, next)
		}
		if err := r.read(member, next); err != nil {
			return err
		}
	}
	_, err = r.decoder.Token()
	return err
}
