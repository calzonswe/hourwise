package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/sirupsen/logrus"
	"github.com/sirupsen/logrus/hooks/test"
)

func newTestLogger() (*logrus.Logger, *test.Hook) {
	log, hook := test.NewNullLogger()
	return log, hook
}

func get(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

func TestHealthz(t *testing.T) {
	log, _ := newTestLogger()
	rec := get(t, NewRouter(Deps{Log: log}), "/healthz")
	if rec.Code != 200 || rec.Body.String() != "OK" {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
}

func TestUnknownAPIPathIsJSON404(t *testing.T) {
	log, _ := newTestLogger()
	rec := get(t, NewRouter(Deps{Log: log}), "/api/nope")
	if rec.Code != 404 || !strings.Contains(rec.Body.String(), `"error":"not_found"`) {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
}

func TestStaticFilesAndIndexFallback(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "index.html"), []byte("<h1>app</h1>"), 0o644)
	os.MkdirAll(filepath.Join(dir, "assets"), 0o755)
	os.WriteFile(filepath.Join(dir, "assets", "a.js"), []byte("js"), 0o644)
	log, _ := newTestLogger()
	r := NewRouter(Deps{Log: log, StaticDir: dir})

	if body := get(t, r, "/assets/a.js").Body.String(); body != "js" {
		t.Fatalf("asset: %q", body)
	}
	if body := get(t, r, "/some/client/route").Body.String(); body != "<h1>app</h1>" {
		t.Fatalf("fallback: %q", body)
	}
	rec := get(t, r, "/../../etc/passwd")
	b, _ := io.ReadAll(rec.Body)
	if string(b) != "<h1>app</h1>" {
		t.Fatalf("path traversal not contained: %q", b)
	}
}

func staticRouter(t *testing.T) http.Handler {
	t.Helper()
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "index.html"), []byte("<h1>app</h1>"), 0o644)
	os.MkdirAll(filepath.Join(dir, "assets"), 0o755)
	os.WriteFile(filepath.Join(dir, "assets", "a.js"), []byte("js"), 0o644)
	log, _ := newTestLogger()
	return NewRouter(Deps{Log: log, StaticDir: dir})
}

func TestStaticCacheHeaders(t *testing.T) {
	r := staticRouter(t)
	for _, p := range []string{"/index.html", "/some/client/route", "/"} {
		if cc := get(t, r, p).Header().Get("Cache-Control"); cc != "no-cache" {
			t.Errorf("%s: Cache-Control = %q, want no-cache", p, cc)
		}
	}
	want := "public, max-age=31536000, immutable"
	if cc := get(t, r, "/assets/a.js").Header().Get("Cache-Control"); cc != want {
		t.Errorf("asset: Cache-Control = %q, want %q", cc, want)
	}
}

func TestMissingAssetIs404(t *testing.T) {
	rec := get(t, staticRouter(t), "/assets/missing.js")
	if rec.Code != 404 {
		t.Fatalf("got %d %q, want 404", rec.Code, rec.Body.String())
	}
}

func TestSecurityHeadersOnAllResponses(t *testing.T) {
	r := staticRouter(t)
	for _, p := range []string{"/healthz", "/api/nope", "/assets/a.js", "/some/route", "/assets/missing.js"} {
		h := get(t, r, p).Header()
		if h.Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%s: X-Content-Type-Options = %q", p, h.Get("X-Content-Type-Options"))
		}
		if h.Get("Referrer-Policy") != "no-referrer" {
			t.Errorf("%s: Referrer-Policy = %q", p, h.Get("Referrer-Policy"))
		}
	}
}
