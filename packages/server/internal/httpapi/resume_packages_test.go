package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestResumePackagesValidation(t *testing.T) {
	doc := map[string]any{"id": "00000000-0000-4000-8000-000000000019", "title": "文章", "content": map[string]any{"version": 1, "markdown": "body"}, "packageName": "面试"}
	state := map[string]any{"version": 2, "documents": []any{doc}, "packages": []string{"面试", "空目录"}}
	check := func(want bool) {
		t.Helper()
		b, err := json.Marshal(state)
		if err != nil || validResume(b) != want {
			t.Fatalf("unexpected validation result for %s", b)
		}
	}
	check(true)
	for _, bad := range []any{nil, []string{"面试", "面试"}, []string{"不存在"}, []string{"面试", " "}, []string{"面试", "a\nb"}, []string{"面试", strings.Repeat("x", 61)}, "invalid"} {
		state["packages"] = bad
		check(false)
	}
	delete(state, "packages")
	check(false)
	delete(doc, "packageName")
	check(true)
}
