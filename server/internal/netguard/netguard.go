// Package netguard keeps requests to addresses that users enter on the public internet.
package netguard

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"strings"
	"time"
)

// ErrBlocked means that a host is, or resolves to, an address that is not public.
var ErrBlocked = errors.New("destination is not a public address")

var blockedRanges = func() []netip.Prefix {
	var ranges []netip.Prefix
	for _, text := range []string{
		"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15",
		"198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4",
		// Special ranges inside publicIPv6: protocol assignments, documentation and 6to4.
		"2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20",
	} {
		ranges = append(ranges, netip.MustParsePrefix(text))
	}
	return ranges
}()

// publicIPv6 is the only part of IPv6 that is given out for public addresses.
var publicIPv6 = netip.MustParsePrefix("2000::/3")

// IsBlockedIP reports whether an address is local, private, reserved or otherwise not public.
func IsBlockedIP(ip net.IP) bool {
	addr, ok := netip.AddrFromSlice(ip)
	if !ok {
		return true
	}
	addr = addr.Unmap()
	if !addr.IsGlobalUnicast() || addr.IsPrivate() || (addr.Is6() && !publicIPv6.Contains(addr)) {
		return true
	}
	for _, blocked := range blockedRanges {
		if blocked.Contains(addr) {
			return true
		}
	}
	return false
}

// IsBlockedHost reports whether a host can be refused without resolving it.
func IsBlockedHost(host string) bool {
	host = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(host), "."))
	if host == "" || host == "localhost" {
		return true
	}
	for _, suffix := range []string{".localhost", ".local", ".internal"} {
		if strings.HasSuffix(host, suffix) {
			return true
		}
	}
	ip := net.ParseIP(host)
	return ip != nil && IsBlockedIP(ip)
}

// DialPublic connects to a public address of the host. It dials the address it has checked, so a
// second DNS answer cannot lead elsewhere. A host with any address that is not public is refused.
func DialPublic(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	if len(ips) == 0 {
		return nil, fmt.Errorf("no address for host")
	}
	for _, ip := range ips {
		if IsBlockedIP(ip.IP) {
			return nil, ErrBlocked
		}
	}
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	var lastErr error
	for _, ip := range ips {
		conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.IP.String(), port))
		if err == nil {
			return conn, nil
		}
		lastErr = err
	}
	return nil, lastErr
}
