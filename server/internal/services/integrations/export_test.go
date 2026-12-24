package integrations

import "net/http"

// UseTransport replaces the connection to external systems.
func (s *Service) UseTransport(transport *http.Transport) { s.client = newClient(transport) }
