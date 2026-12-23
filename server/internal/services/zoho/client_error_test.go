package zoho

import (
	"context"
	"strings"
	"testing"
)

func TestNetworkErrorOmitsTheAddress(t *testing.T) {
	client, clientErr := NewClient(&Config{BaseURL: "http://127.0.0.1:1", APIVersion: "v8", AuthToken: "token"})
	if clientErr != nil {
		t.Fatal(clientErr)
	}
	_, err := NewContactService(client).SearchByPhone(context.Background(), "6581234567")
	if err == nil || strings.Contains(err.Error(), "6581234567") {
		t.Fatalf("err = %v", err)
	}
}
