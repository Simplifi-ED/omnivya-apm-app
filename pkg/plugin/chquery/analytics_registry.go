package chquery

// RegisteredEvents lists canonical product analytics event names (mirrors events/registry.yaml).
var RegisteredEvents = map[string]bool{
	"page_viewed":       true,
	"user_signed_up":    true,
	"user_logged_in":    true,
	"identify":          true,
	"feature_used":      true,
	"checkout_started":  true,
	"payment_completed": true,
	"error_shown":       true,
}

// PIIDenylistProps lists property keys subject to piiMode ("hash" or "drop").
var PIIDenylistProps = map[string]bool{
	"email":    true,
	"ip":       true,
	"phone":    true,
	"password": true,
	"token":    true,
	"secret":   true,
}
