package admin

import "testing"

func TestBuildUserPhoneFilterTermsIncludesRawAndDigits(t *testing.T) {
	terms := buildUserPhoneFilterTerms(" +65 8642 4504 ")

	if len(terms) != 2 {
		t.Fatalf("expected raw and digit-only terms, got %#v", terms)
	}
	if terms[0] != "%+65 8642 4504%" {
		t.Fatalf("expected raw LIKE term, got %q", terms[0])
	}
	if terms[1] != "%6586424504%" {
		t.Fatalf("expected digit-only LIKE term, got %q", terms[1])
	}
}

func TestBuildUserPhoneFilterTermsDeduplicatesDigitsOnlyInput(t *testing.T) {
	terms := buildUserPhoneFilterTerms("6586424504")

	if len(terms) != 1 {
		t.Fatalf("expected one term for digit-only input, got %#v", terms)
	}
	if terms[0] != "%6586424504%" {
		t.Fatalf("expected digit-only LIKE term, got %q", terms[0])
	}
}
