package piconf

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const catalogEndpoint = "https://registry.npmjs.org/-/v1/search"

// CatalogItem is one pi package that can be installed from the app.
type CatalogItem struct {
	Name        string `json:"name"`
	Version     string `json:"version"`
	Description string `json:"description,omitempty"`
	Source      string `json:"source"`
	Homepage    string `json:"homepage,omitempty"`
	Repository  string `json:"repository,omitempty"`
}

// Catalog searches the npm registry for pi packages. The install action adds
// the returned source to pi's package list.
func (s *Service) Catalog(query string) ([]CatalogItem, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	return searchCatalog(ctx, http.DefaultClient, catalogEndpoint, query)
}

func searchCatalog(ctx context.Context, client *http.Client, endpoint, query string) ([]CatalogItem, error) {
	query = strings.TrimSpace(query)
	if len(query) > 120 {
		return nil, errors.New("catalog query is too long")
	}
	text := "keywords:pi-package"
	if query != "" {
		text += " " + query
	}
	u, err := url.Parse(endpoint)
	if err != nil {
		return nil, err
	}
	params := u.Query()
	params.Set("text", text)
	params.Set("size", "30")
	u.RawQuery = params.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("package catalog returned HTTP %d", resp.StatusCode)
	}
	var body struct {
		Objects []struct {
			Package struct {
				Name        string   `json:"name"`
				Version     string   `json:"version"`
				Description string   `json:"description"`
				Keywords    []string `json:"keywords"`
				Links       struct {
					Homepage   string `json:"homepage"`
					Repository string `json:"repository"`
				} `json:"links"`
			} `json:"package"`
		} `json:"objects"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&body); err != nil {
		return nil, err
	}
	out := make([]CatalogItem, 0, len(body.Objects))
	seen := map[string]bool{}
	for _, obj := range body.Objects {
		name := strings.TrimSpace(obj.Package.Name)
		if name == "" || seen[name] {
			continue
		}
		hasPi := false
		for _, keyword := range obj.Package.Keywords {
			if strings.EqualFold(keyword, "pi-package") {
				hasPi = true
				break
			}
		}
		if !hasPi {
			continue
		}
		seen[name] = true
		source := "npm:" + name
		if version := strings.TrimSpace(obj.Package.Version); version != "" {
			source += "@" + version
		}
		out = append(out, CatalogItem{
			Name:        name,
			Version:     obj.Package.Version,
			Description: obj.Package.Description,
			Source:      source,
			Homepage:    obj.Package.Links.Homepage,
			Repository:  obj.Package.Links.Repository,
		})
	}
	return out, nil
}
