package api

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// The nginx template logs only the route families it lists, so a new family must be added there.
func TestNginxTemplateListsRouteFamilies(t *testing.T) {
	raw, err := os.ReadFile("../../../deployment/templates/nginx-admin-portal.conf")
	if err != nil {
		t.Fatal(err)
	}
	listed := map[string]bool{}
	for _, m := range regexp.MustCompile(`"~\^\(\?<\w+>/(api|admin)/\(\?:([^)]*)\)\)`).FindAllStringSubmatch(string(raw), -1) {
		for _, name := range strings.Split(strings.ReplaceAll(m[2], `\.`, "."), "|") {
			listed["/"+m[1]+"/"+name] = true
		}
	}
	missing := map[string]bool{}
	for _, route := range NewRouter(Dependencies{}).Routes() {
		parts := strings.Split(route.Path, "/")
		if len(parts) < 3 || (parts[1] != "api" && parts[1] != "admin") || strings.ContainsAny(parts[2], ":*") || parts[2] == "" {
			continue
		}
		if family := "/" + parts[1] + "/" + parts[2]; !listed[family] {
			missing[family] = true
		}
	}
	if len(missing) > 0 {
		t.Errorf("add to the map in the template: %v", missing)
	}

	// Nothing else may be copied into the log.
	for _, m := range regexp.MustCompile(`"~(\^\(\?<\w+>[^"]*)"`).FindAllStringSubmatch(string(raw), -1) {
		pattern := regexp.MustCompile(strings.Replace(m[1], "(?<", "(?P<", 1))
		for _, path := range []string{"/api/private-name", "/admin/private-name", "/admin/openapiXjson", "/admin/swaggerYjson", "/api/auth-private"} {
			if pattern.MatchString(path) {
				t.Errorf("%s matches %s", path, m[1])
			}
		}
	}
}
