#!/bin/bash

echo "=== Testing OTP Authentication Flow ==="
echo ""

# Test 1: Send OTP
echo "1. Testing Send OTP endpoint..."
echo "   Phone: 1234567890"
echo ""

RESPONSE=$(curl -s -X POST http://localhost:8080/api/wapro/auth/send-otp \
  -H "Content-Type: application/json" \
  -d '{"phone": "1234567890"}')

echo "Response: $RESPONSE"
echo ""

# Check if response contains success message
if echo "$RESPONSE" | grep -q "OTP sent"; then
  echo "✅ Send OTP successful"
else
  echo "❌ Send OTP failed"
  echo "$RESPONSE" | jq '.'
fi

echo ""
echo "=== Test Complete ==="
echo ""
echo "Next steps:"
echo "1. Check extension logs for WhatsApp message sent"
echo "2. Use the OTP code received in WhatsApp"
echo "3. Test VerifyOTP endpoint with: curl -X POST http://localhost:8080/api/wapro/auth/verify-otp -H 'Content-Type: application/json' -d '{\"phone\": \"1234567890\", \"code\": \"123456\"}'"
