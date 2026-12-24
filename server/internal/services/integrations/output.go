package integrations

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"strconv"
	"strings"
)

var (
	outputName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,63}$`)
	outputPath = regexp.MustCompile(`^\$(?:\.[^.\[\]'"\s]+|\[\d{1,6}\]|\['[^'\]]+'\])*$`)
	pathStep   = regexp.MustCompile(`\.([^.\[\]'"\s]+)|\[(\d{1,6})\]|\['([^'\]]+)'\]`)
)

func checkOutput(output map[string]string) error {
	if len(output) > maxFields {
		return invalid("too many output fields")
	}
	for name, path := range output {
		if !outputName.MatchString(name) {
			return invalid("invalid output field name")
		}
		if len(path) > 500 || !outputPath.MatchString(path) {
			return invalid("the output path of %s must look like $.items[0].name", name)
		}
	}
	return nil
}

// pick follows a path. Whatever it does not find is nil.
func pick(answer any, path string) any {
	for _, step := range pathStep.FindAllStringSubmatch(strings.TrimPrefix(path, "$"), -1) {
		if step[2] != "" {
			items, _ := answer.([]any)
			position, _ := strconv.Atoi(step[2])
			if position >= len(items) {
				return nil
			}
			answer = items[position]
			continue
		}
		fields, _ := answer.(map[string]any)
		answer = fields[step[1]+step[3]]
	}
	return answer
}

// readOutput takes the wanted fields from an answer. Without any, it returns the answer as it is.
func readOutput(answer []byte, contentType string, output map[string]string) (any, error) {
	answer = bytes.TrimSpace(answer)
	var parsed any
	if len(answer) > 0 {
		err := decodeJSON(answer, &parsed)
		if err != nil {
			if len(output) > 0 || strings.Contains(strings.ToLower(contentType), "json") {
				return nil, err
			}
			parsed = strings.ToValidUTF8(string(answer), "\uFFFD")
		}
	}
	if len(output) == 0 {
		return parsed, nil
	}
	fields := make(map[string]any, len(output))
	for name, path := range output {
		fields[name] = pick(parsed, path)
	}
	return fields, nil
}

// decodeJSON reads exactly one JSON value and keeps numbers as they are written.
func decodeJSON(raw []byte, into any) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(into); err != nil {
		return err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("more than one JSON value")
	}
	return nil
}
