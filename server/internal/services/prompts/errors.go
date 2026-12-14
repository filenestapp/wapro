package prompts

import "errors"

var errNoPromptText = errors.New("no text found in incomingMessage or quotedMsg")

// IsNoPromptTextError reports whether a prompt failed because the request carried no text.
func IsNoPromptTextError(err error) bool {
	return errors.Is(err, errNoPromptText)
}
