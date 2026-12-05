package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func send(t *testing.T, h http.Handler, method, path, body, password string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if password != "" {
		req.Header.Set("X-Settings-Password", password)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestStorageStatusAndToggleWithoutPassword(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, false)
	r := NewRouter(d)
	if body := get(t, r, "/api/storage").Body.String(); !strings.Contains(body, `"enabled":false`) || !strings.Contains(body, `"passwordRequired":false`) || !strings.Contains(body, `"downloading":null`) {
		t.Fatal(body)
	}
	if rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, ""); rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	if s, _ := st.Settings(); !s.Enabled {
		t.Fatal("not persisted")
	}
}

func TestSwitchingOnWakesCollector(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	s := New(d)
	woken := 0
	s.h.onEnable = func() { woken++ }
	r := s.Handler()
	send(t, r, "PUT", "/api/storage", `{"enabled":true}`, "")
	send(t, r, "PUT", "/api/storage", `{"enabled":false}`, "")
	if woken != 1 {
		t.Fatalf("woken %d times, want 1", woken)
	}
}

func TestPasswordRequired(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	d.SettingsPassword = "s3cret"
	log, hook := newTestLogger()
	d.Log = log
	r := NewRouter(d)
	for _, pw := range []string{"", "nope-attempt"} {
		rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, pw)
		if rec.Code != 403 || !strings.Contains(rec.Body.String(), `"wrong_password"`) {
			t.Fatalf("%q: %d %s", pw, rec.Code, rec.Body.String())
		}
	}
	if rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, "s3cret"); rec.Code != 200 {
		t.Fatalf("%d", rec.Code)
	}
	if rec := send(t, r, "DELETE", "/api/storage/data", "", "nope-attempt"); rec.Code != 403 {
		t.Fatalf("delete without password: %d", rec.Code)
	}
	for _, e := range hook.AllEntries() {
		if strings.Contains(e.Message, "s3cret") || strings.Contains(e.Message, "nope-attempt") {
			t.Fatalf("password in log: %q", e.Message)
		}
	}
	if !strings.Contains(get(t, r, "/api/storage").Body.String(), `"passwordRequired":true`) {
		t.Fatal("passwordRequired not reported")
	}
}

func TestWrongPasswordIsSlow(t *testing.T) {
	passwordDelay = 50 * time.Millisecond
	defer func() { passwordDelay = 0 }()
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	d.SettingsPassword = "s3cret"
	start := time.Now()
	send(t, NewRouter(d), "PUT", "/api/storage", `{"enabled":true}`, "nope")
	if time.Since(start) < 50*time.Millisecond {
		t.Fatal("no delay on wrong password")
	}
}

func TestPutNeedsJSON(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	req := httptest.NewRequest("PUT", "/api/storage", strings.NewReader(`enabled=true`))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	NewRouter(d).ServeHTTP(rec, req)
	if rec.Code != 415 {
		t.Fatalf("%d", rec.Code)
	}
}

func TestPutBodyIsLimited(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, false)
	body := `{"enabled":true,"pad":"` + strings.Repeat("x", 2048) + `"}`
	rec := send(t, NewRouter(d), "PUT", "/api/storage", body, "")
	if rec.Code != 400 || !strings.Contains(rec.Body.String(), `"bad_request"`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	if s, _ := st.Settings(); s.Enabled {
		t.Fatal("an oversized body changed the setting")
	}
}

func TestDeleteSavedData(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, true)
	r := NewRouter(d)
	get(t, r, novPath)
	if rec := send(t, r, "DELETE", "/api/storage/data", "", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"months":0`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	if s, _ := st.Settings(); !s.Enabled {
		t.Fatal("delete changed settings")
	}
}

func TestStorageUnavailable(t *testing.T) {
	_, _, d, _ := completeSetup(t)
	r := NewRouter(d) // no Store
	if !strings.Contains(get(t, r, "/api/storage").Body.String(), `"available":false`) {
		t.Fatal("available not false")
	}
	if rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, ""); rec.Code != 503 {
		t.Fatalf("%d", rec.Code)
	}
	if rec := send(t, r, "DELETE", "/api/storage/data", "", ""); rec.Code != 503 {
		t.Fatalf("%d", rec.Code)
	}
}

// The browser sends the password percent-encoded (encodeURIComponent), so
// any character works; surrounding spaces are ignored on both sides.
func TestNonASCIIPassword(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	d.SettingsPassword = "åäö€ pass"
	r := NewRouter(d)
	for _, tc := range []struct {
		sent string
		code int
	}{
		{"%C3%A5%C3%A4%C3%B6%E2%82%AC%20pass", 200},
		{"%20%C3%A5%C3%A4%C3%B6%E2%82%AC%20pass%20", 200},
		{"%C3%A5%C3%A4%C3%B6%E2%82%AC", 403},
		{"%zz", 403}, // not decodable: wrong password, not a crash
	} {
		if rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, tc.sent); rec.Code != tc.code {
			t.Fatalf("%q: %d %s", tc.sent, rec.Code, rec.Body.String())
		}
	}
}

// A request sent by a page from another website carries that site's Origin.
// Changing requests from a foreign Origin are refused. (This does not stop
// DNS rebinding, where Origin and Host match; see checkOrigin.)
func TestForeignOriginIsRefused(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, false)
	r := NewRouter(d)
	do := func(method, path, origin string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "http://hourwise.lan:3000"+path, strings.NewReader(`{"enabled":true}`))
		req.Header.Set("Content-Type", "application/json")
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}
	for _, o := range []string{"http://evil.example:3000", "null", "::bad"} {
		for _, m := range [][2]string{{"PUT", "/api/storage"}, {"DELETE", "/api/storage/data"}} {
			rec := do(m[0], m[1], o)
			if rec.Code != 403 || !strings.Contains(rec.Body.String(), `"bad_origin"`) {
				t.Fatalf("%s %s from %q: %d %s", m[0], m[1], o, rec.Code, rec.Body.String())
			}
		}
	}
	if s, _ := st.Settings(); s.Enabled {
		t.Fatal("foreign origin changed settings")
	}
	// Same origin (any letter case) and no Origin at all (curl) are fine.
	for _, o := range []string{"http://hourwise.lan:3000", "http://HourWise.lan:3000", ""} {
		if rec := do("PUT", "/api/storage", o); rec.Code != 200 {
			t.Fatalf("%q: %d %s", o, rec.Code, rec.Body.String())
		}
	}
}

// "enabled" survives a restart: a new Server over the same store reports it.
func TestEnabledSurvivesRestart(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	send(t, NewRouter(d), "PUT", "/api/storage", `{"enabled":true}`, "")
	if body := get(t, NewRouter(d), "/api/storage").Body.String(); !strings.Contains(body, `"enabled":true`) {
		t.Fatal(body)
	}
}
