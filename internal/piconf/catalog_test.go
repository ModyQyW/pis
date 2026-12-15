package piconf

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSearchCatalogFiltersAndParses(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("text") != "keywords:pi-package demo" {
			t.Errorf("text = %q", r.URL.Query().Get("text"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"objects":[
			{"package":{"name":"pi-demo","version":"1.2.0","description":"Demo","keywords":["pi-package"],"links":{"homepage":"https://example.com","repository":"https://github.com/x/y"}}},
			{"package":{"name":"pi-demo","version":"1.2.0","keywords":["pi-package"]}},
			{"package":{"name":"other","version":"1.0.0","keywords":["unrelated"]}}
		]}`))
	}))
	defer server.Close()
	items, err := searchCatalog(context.Background(), server.Client(), server.URL, "demo")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 {
		t.Fatalf("items = %+v", items)
	}
	if items[0].Name != "pi-demo" || items[0].Source != "npm:pi-demo@1.2.0" || items[0].Description != "Demo" {
		t.Fatalf("item = %+v", items[0])
	}
}

func TestSearchCatalogRejectsBadStatus(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "fail", http.StatusInternalServerError)
	}))
	defer server.Close()
	_, err := searchCatalog(context.Background(), server.Client(), server.URL, "x")
	if err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("err = %v", err)
	}
}
