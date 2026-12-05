package storage

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/sirupsen/logrus"
	"github.com/sirupsen/logrus/hooks/test"
)

func open(t *testing.T) (*Store, string, *test.Hook) {
	t.Helper()
	dir := t.TempDir()
	log, hook := test.NewNullLogger()
	s, err := Open(dir, log)
	if err != nil {
		t.Fatal(err)
	}
	return s, dir, hook
}

func month(home, ym string) Month {
	return Month{Home: home, Month: ym, FetchedAt: time.Date(2026, 12, 5, 6, 12, 0, 0, time.UTC), Settled: true, Response: json.RawMessage(`{"x":1}`)}
}

func TestMonthRoundTrip(t *testing.T) {
	s, dir, _ := open(t)
	if err := s.WriteMonth(month("h-1", "2026-11")); err != nil {
		t.Fatal(err)
	}
	got, ok := s.ReadMonth("h-1", "2026-11")
	if !ok || got.Version != 1 || !got.Settled || string(got.Response) != `{"x":1}` {
		t.Fatalf("got %+v ok=%v", got, ok)
	}
	if _, err := os.Stat(filepath.Join(dir, "homes", "h-1", "2026-11.json")); err != nil {
		t.Fatal(err)
	}
}

func TestMissingMonth(t *testing.T) {
	s, _, _ := open(t)
	if _, ok := s.ReadMonth("h-1", "2020-01"); ok {
		t.Fatal("missing month reported as present")
	}
}

// A power cut between writing the temporary file and renaming it must leave
// the old file intact; the leftover .tmp is removed at the next start.
func TestInterruptedWriteKeepsOldFile(t *testing.T) {
	s, dir, _ := open(t)
	s.WriteMonth(month("h-1", "2026-11"))
	tmp := filepath.Join(dir, "homes", "h-1", "2026-11.json.tmp")
	os.WriteFile(tmp, []byte(`{"half`), 0o600)
	got, ok := s.ReadMonth("h-1", "2026-11")
	if !ok || string(got.Response) != `{"x":1}` {
		t.Fatal("old file not intact")
	}
	if _, err := Open(dir, logrus.New()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(tmp); !os.IsNotExist(err) {
		t.Fatal("leftover .tmp not removed at start-up")
	}
}

func TestCorruptFileIsSetAside(t *testing.T) {
	s, dir, hook := open(t)
	p := filepath.Join(dir, "homes", "h-1")
	os.MkdirAll(p, 0o700)
	os.WriteFile(filepath.Join(p, "2026-11.json"), []byte(`not json`), 0o600)
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("corrupt file read as valid")
	}
	if _, err := os.Stat(filepath.Join(p, "2026-11.json.corrupt")); err != nil {
		t.Fatal("corrupt file not renamed")
	}
	if hook.LastEntry() == nil || hook.LastEntry().Level != logrus.WarnLevel {
		t.Fatal("no warning logged")
	}
}

func TestWrongMonthInsideIsCorrupt(t *testing.T) {
	s, _, _ := open(t)
	m := month("h-1", "2026-10")
	s.WriteMonth(m)
	// rename on disk so file name and content disagree
	// (simulates a hand-edited or misplaced file)
	os.Rename(filepath.Join(s.dir, "homes", "h-1", "2026-10.json"), filepath.Join(s.dir, "homes", "h-1", "2026-11.json"))
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("file with wrong month inside accepted")
	}
}

func TestUnknownVersionIsMissing(t *testing.T) {
	s, dir, _ := open(t)
	p := filepath.Join(dir, "homes", "h-1")
	os.MkdirAll(p, 0o700)
	os.WriteFile(filepath.Join(p, "2026-11.json"), []byte(`{"version":99,"home":"h-1","month":"2026-11"}`), 0o600)
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("unknown version accepted")
	}
}

func TestBadHomeIDs(t *testing.T) {
	s, _, _ := open(t)
	for _, id := range []string{"../x", "a/b", "", "h 1"} {
		if ValidHomeID(id) {
			t.Errorf("%q accepted", id)
		}
		if err := s.WriteMonth(month(id, "2026-11")); err == nil {
			t.Errorf("write with %q accepted", id)
		}
	}
	if err := s.WriteMonth(month("h-1", "../../x")); err == nil {
		t.Error("bad month accepted")
	}
}

func TestSettingsDefaultAndSave(t *testing.T) {
	s, dir, _ := open(t)
	got, err := s.Settings()
	if err != nil || got.Enabled || got.Version != 1 {
		t.Fatalf("default = %+v, %v", got, err)
	}
	s.SaveSettings(Settings{Enabled: true, FirstEmptyMonth: map[string]string{"h-1": "2021-07"}})
	s2, _ := Open(dir, logrus.New())
	got, _ = s2.Settings()
	if !got.Enabled || got.FirstEmptyMonth["h-1"] != "2021-07" {
		t.Fatalf("after restart = %+v", got)
	}
}

func TestDeleteKeepsSettingsAndStats(t *testing.T) {
	s, dir, _ := open(t)
	s.SaveSettings(Settings{Enabled: true})
	s.WriteMonth(month("h-1", "2026-10"))
	s.WriteMonth(month("h-1", "2026-11"))
	st, _ := s.Stats()
	if st.Months != 2 || st.First != "2026-10" || st.Last != "2026-11" || st.Bytes <= 0 {
		t.Fatalf("stats = %+v", st)
	}
	n, err := s.DeleteMonths()
	if err != nil || n != 2 {
		t.Fatalf("deleted %d, %v", n, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "settings.json")); err != nil {
		t.Fatal("settings.json deleted")
	}
	if st, _ := s.Stats(); st.Months != 0 {
		t.Fatalf("stats after delete = %+v", st)
	}
}

func TestSavedMonthsOldestFirst(t *testing.T) {
	s, _, _ := open(t)
	s.WriteMonth(month("h-1", "2026-11"))
	s.WriteMonth(month("h-1", "2026-09"))
	ms, err := s.SavedMonths("h-1")
	if err != nil || len(ms) != 2 || ms[0].Month != "2026-09" {
		t.Fatalf("got %+v %v", ms, err)
	}
}
