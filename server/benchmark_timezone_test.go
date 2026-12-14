package main

import (
	"testing"
	"time"
)

// Cached timezone variable (simulating the optimization)
var cachedTimezone = time.Local

// BenchmarkTimeLocalDirect benchmarks direct use of time.Local
func BenchmarkTimeLocalDirect(b *testing.B) {
	utcTime, _ := time.Parse(time.RFC3339, "2025-11-18T02:00:51.804Z")
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = utcTime.In(time.Local)
	}
}

// BenchmarkTimeLocalCached benchmarks using cached timezone
func BenchmarkTimeLocalCached(b *testing.B) {
	utcTime, _ := time.Parse(time.RFC3339, "2025-11-18T02:00:51.804Z")
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = utcTime.In(cachedTimezone)
	}
}

// BenchmarkParseAndConvertDirect benchmarks full parse and convert with time.Local
func BenchmarkParseAndConvertDirect(b *testing.B) {
	sinceStr := "2025-11-18T02:00:51.804Z"
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		parsed, _ := time.Parse(time.RFC3339, sinceStr)
		_ = parsed.In(time.Local)
	}
}

// BenchmarkParseAndConvertCached benchmarks full parse and convert with cached timezone
func BenchmarkParseAndConvertCached(b *testing.B) {
	sinceStr := "2025-11-18T02:00:51.804Z"
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		parsed, _ := time.Parse(time.RFC3339, sinceStr)
		_ = parsed.In(cachedTimezone)
	}
}
