package api

// Issue #64: while AUTH_REQUIRE_VERIFIED_EMAIL=true, a workspace whose account email is not
// verified is refused every route of the secured extension group and the protected admin group
// except these. An entry ending in "/*" covers the routes below it.

// extensionVerifiedEmailExempt keeps signing in and verifying (/auth/*), the plan and the
// billing portal of an existing subscription, and the extension's realtime connection (/ws and
// its pending-message fetch), which the wapro-app WhatsApp-code sign-in needs. Checkout is gated
// because it can start a Stripe trial; the command bridge (/ws/whatsapp-command, /ws/task-push)
// is gated too.
func extensionVerifiedEmailExempt(base string) []string {
	return []string{base + "/auth/*", base + "/billing/subscription", base + "/billing/portal-session", base + "/ws", base + "/ws/pending"}
}

// adminVerifiedEmailExempt keeps signing out, the admin's own profile and password, and
// verifying.
func adminVerifiedEmailExempt(base string) []string {
	return []string{base + "/logout", base + "/me", base + "/change-password", base + "/auth/email/*"}
}
