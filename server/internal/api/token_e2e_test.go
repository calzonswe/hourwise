package api

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/calzonswe/hourwise/server/internal/cache"
	"github.com/calzonswe/hourwise/server/internal/tibber"
)

const secretToken = "secret-xyz"

// leakyTibber is a fake Tibber that echoes the token back the way a badly
// behaved server might. In "homes" mode the homes list works and only data
// queries fail, so /api/period reaches the failing call.
func leakyTibber(t *testing.T, mode string) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth := r.Header.Get("Authorization")
		isData := strings.Contains(readBody(r), "homeId")
		if strings.HasSuffix(mode, "-data") && !isData {
			fmt.Fprint(w, `{"data":{"viewer":{"homes":[{"id":"h1","address":{"address1":"A 1","city":"X"},"meteringPointData":{"priceAreaCode":"SE3","gridAreaCode":"STH"}}]}}}`)
			return
		}
		if strings.HasPrefix(mode, "http500") {
			w.WriteHeader(500)
			fmt.Fprintf(w, "internal error, request had %s", auth)
			return
		}
		fmt.Fprintf(w, `{"errors":[{"message":"bad input %s","extensions":{"code":"BAD_USER_INPUT"}}]}`, auth)
	}))
}

func readBody(r *http.Request) string {
	b := make([]byte, 4096)
	n, _ := r.Body.Read(b)
	return string(b[:n])
}

func TestTokenNeverLeaksFromUpstreamErrors(t *testing.T) {
	for _, mode := range []string{"http500", "graphql", "http500-data", "graphql-data"} {
		t.Run(mode, func(t *testing.T) {
			srv := leakyTibber(t, mode)
			defer srv.Close()
			log, hook := newTestLogger()
			now := func() time.Time { return testNow }
			d := Deps{
				Tibber: tibber.New(srv.URL, secretToken, log), Esett: &fakeEsett{generate: true},
				Cache: cache.New(200, now), Log: log, Now: now,
				TokenConfigured: true, Resolution: tibber.Hourly, Version: "test",
			}
			r := NewRouter(d)
			for _, path := range []string{"/api/homes", "/api/period?home=h1&month=2026-11", "/api/status"} {
				rec := get(t, r, path)
				if strings.Contains(rec.Body.String(), secretToken) || strings.Contains(rec.Body.String(), "Bearer") {
					t.Errorf("%s response leaks: %s", path, rec.Body.String())
				}
			}
			for _, e := range hook.AllEntries() {
				line := e.Message
				for k, v := range e.Data {
					line += fmt.Sprintf(" %s=%v", k, v)
				}
				if strings.Contains(line, secretToken) {
					t.Errorf("log leaks token: %s", line)
				}
			}
			if len(hook.AllEntries()) == 0 {
				t.Fatal("expected the failures to be logged")
			}
		})
	}
}
