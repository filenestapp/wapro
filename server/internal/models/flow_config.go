package models

import (
	"bytes"
	"encoding/json"
	"strings"
)

// CleanFlowConfig returns a flow's settings without the token fields that belong only on the device
// where they were typed, and whether there were any. The panel does the same before an upload
// (extension/src/utils/actionSecrets.ts). Anything that is not such a config is returned unchanged.
func CleanFlowConfig(config string) (string, bool) {
	if !strings.HasPrefix(strings.TrimSpace(config), "{") {
		return config, false
	}
	decoder := json.NewDecoder(strings.NewReader(config))
	decoder.UseNumber()
	var root map[string]interface{}
	if err := decoder.Decode(&root); err != nil || decoder.More() {
		return config, false
	}

	found := dropDeviceToken(root)
	if graph, ok := root["workflowGraph"].(map[string]interface{}); ok {
		nodes, _ := graph["nodes"].([]interface{})
		for _, item := range nodes {
			node, _ := item.(map[string]interface{})
			if data, ok := node["data"].(map[string]interface{}); ok && dropDeviceToken(data) {
				found = true
			}
		}
	}
	if !found {
		return config, false
	}

	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(root); err != nil {
		return config, false
	}
	return strings.TrimSuffix(out.String(), "\n"), true
}

func dropDeviceToken(settings map[string]interface{}) bool {
	value, ok := settings["token"]
	if !ok || value == nil || value == "" {
		return false
	}
	delete(settings, "token")
	return true
}
