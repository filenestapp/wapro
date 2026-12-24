package netguard

import (
	"context"
	"errors"
	"net"
	"testing"
)

func TestIsBlockedIP(t *testing.T) {
	for _, ip := range []string{"127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
		"198.18.0.1", "224.0.0.1", "240.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "ff02::1",
		"::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", "::127.0.0.1", "192.88.99.1",
		"100::1", "2001:db8::1", "2001:2::1", "2001:20::1", "3fff::1", "5f00::1", "4000::1", "fec0::1"} {
		if !IsBlockedIP(net.ParseIP(ip)) {
			t.Errorf("%s is not blocked", ip)
		}
	}
	for _, ip := range []string{"93.184.216.34", "8.8.8.8", "::ffff:8.8.8.8", "2606:4700:4700::1111", "2001:4860:4860::8888"} {
		if IsBlockedIP(net.ParseIP(ip)) {
			t.Errorf("%s is blocked", ip)
		}
	}
	if !IsBlockedIP(nil) {
		t.Error("no address is not blocked")
	}
}

func TestIsBlockedHost(t *testing.T) {
	for _, host := range []string{"", "localhost", "LOCALHOST.", "a.localhost", "printer.local", "db.internal", "10.0.0.1", "::1"} {
		if !IsBlockedHost(host) {
			t.Errorf("%q is not blocked", host)
		}
	}
	for _, host := range []string{"api.example.com", "8.8.8.8", "localhost.example.com"} {
		if IsBlockedHost(host) {
			t.Errorf("%q is blocked", host)
		}
	}
}

func TestDialPublicRefusesResolvedLocalAddress(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	if _, err := DialPublic(context.Background(), "tcp", listener.Addr().String()); !errors.Is(err, ErrBlocked) {
		t.Fatalf("got %v", err)
	}
}
