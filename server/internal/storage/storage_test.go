package storage

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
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
	s, dir, hook := open(t)
	m := month("h-1", "2026-10")
	s.WriteMonth(m)
	// rename on disk so file name and content disagree
	// (simulates a hand-edited or misplaced file)
	os.Rename(filepath.Join(s.dir, "homes", "h-1", "2026-10.json"), filepath.Join(s.dir, "homes", "h-1", "2026-11.json"))
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("file with wrong month inside accepted")
	}
	if _, err := os.Stat(filepath.Join(dir, "homes", "h-1", "2026-11.json.corrupt")); err != nil {
		t.Fatal("wrong-month file not renamed to .corrupt")
	}
	if e := hook.LastEntry(); e == nil || e.Level != logrus.WarnLevel {
		t.Fatal("no warning logged for wrong-month file")
	}
}

func TestUnknownVersionIsMissing(t *testing.T) {
	s, dir, hook := open(t)
	p := filepath.Join(dir, "homes", "h-1")
	os.MkdirAll(p, 0o700)
	os.WriteFile(filepath.Join(p, "2026-11.json"), []byte(`{"version":99,"home":"h-1","month":"2026-11"}`), 0o600)
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("unknown version accepted")
	}
	if e := hook.LastEntry(); e == nil || e.Level != logrus.WarnLevel || !strings.Contains(e.Message, "unknown format version 99") {
		t.Fatalf("no warning logged for unknown version, last = %+v", e)
	}
}

func TestCorruptFileRenameFailureIsLogged(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root ignores directory permissions")
	}
	s, dir, hook := open(t)
	p := filepath.Join(dir, "homes", "h-1")
	os.MkdirAll(p, 0o700)
	os.WriteFile(filepath.Join(p, "2026-11.json"), []byte(`not json`), 0o600)
	// Read-only folder: the file can be read but not renamed.
	os.Chmod(p, 0o500)
	t.Cleanup(func() { os.Chmod(p, 0o700) })
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("corrupt file read as valid")
	}
	e := hook.LastEntry()
	if e == nil || e.Level != logrus.WarnLevel || !strings.Contains(e.Message, "could not be renamed") {
		t.Fatalf("rename failure not logged correctly, last = %+v", e)
	}
	if strings.Contains(e.Message, "renamed to .corrupt and") {
		t.Fatalf("log claims a rename that did not happen: %q", e.Message)
	}
	if _, err := os.Stat(filepath.Join(p, "2026-11.json.corrupt")); !os.IsNotExist(err) {
		t.Fatal(".corrupt file exists although the rename failed")
	}
}

func TestSetAsideKeepsFileThatBecameGood(t *testing.T) {
	s, dir, _ := open(t)
	// ReadMonth saw a bad file, but a writer has replaced it with a good one
	// before the rename: the good file must stay where it is.
	s.WriteMonth(month("h-1", "2026-11"))
	p := filepath.Join(dir, "homes", "h-1", "2026-11.json")
	s.setAside(p, "h-1", "2026-11")
	if _, ok := s.ReadMonth("h-1", "2026-11"); !ok {
		t.Fatal("good file was moved away")
	}
	if _, err := os.Stat(p + ".corrupt"); !os.IsNotExist(err) {
		t.Fatal("good file renamed to .corrupt")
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

// HomeIDs lists saved home folders that hold at least one month, valid IDs only.
func TestHomeIDs(t *testing.T) {
	s, dir, _ := open(t)
	for _, m := range []Month{month("h-2", "2026-10"), month("h-1", "2026-11")} {
		if err := s.WriteMonth(m); err != nil {
			t.Fatal(err)
		}
	}
	for _, d := range []string{"empty-home", "bad.id"} {
		if err := os.MkdirAll(filepath.Join(dir, "homes", d), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	os.WriteFile(filepath.Join(dir, "homes", "bad.id", "2026-11.json"), []byte(`{}`), 0o600)
	os.WriteFile(filepath.Join(dir, "homes", "stray-file"), []byte(`x`), 0o600)
	ids, err := s.HomeIDs()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(ids, ",") != "h-1,h-2" {
		t.Fatalf("ids = %v", ids)
	}
}

func TestSetAsideMonth(t *testing.T) {
	s, dir, _ := open(t)
	s.WriteMonth(month("h1", "2026-11"))
	if err := s.SetAsideMonth("h1", "2026-11"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "homes", "h1", "2026-11.json.corrupt")); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.ReadMonth("h1", "2026-11"); ok {
		t.Fatal("still readable")
	}
	if err := s.SetAsideMonth("h1", "2026-11"); err != nil {
		t.Fatalf("missing file: %v", err)
	}
	if err := s.SetAsideMonth("../x", "2026-11"); err != ErrBadHome {
		t.Fatalf("bad id: %v", err)
	}
}

func hasWarning(hook *test.Hook, substr string) bool {
	for _, e := range hook.AllEntries() {
		if e.Level <= logrus.WarnLevel && strings.Contains(e.Message, substr) {
			return true
		}
	}
	return false
}

func TestStatsLogsSkippedFiles(t *testing.T) {
	s, dir, hook := open(t)
	s.WriteMonth(month("h1", "2026-11"))
	if err := os.Symlink(filepath.Join(dir, "nowhere"), filepath.Join(dir, "homes", "h1", "2026-10.json")); err != nil {
		t.Fatal(err)
	}
	st, err := s.Stats()
	if err != nil || st.Months != 1 {
		t.Fatalf("%+v %v", st, err)
	}
	if !hasWarning(hook, "2026-10.json") {
		t.Fatal("skipped file not logged")
	}
}

func TestLeftoverTmpRemovalFailureIsLogged(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permissions are not enforced for root")
	}
	dir := t.TempDir()
	home := filepath.Join(dir, "homes", "h1")
	os.MkdirAll(home, 0o700)
	os.WriteFile(filepath.Join(home, "2026-11.json.tmp"), []byte("x"), 0o600)
	os.Chmod(home, 0o500)
	t.Cleanup(func() { os.Chmod(home, 0o700) })
	log, hook := test.NewNullLogger()
	if _, err := Open(dir, log); err != nil {
		t.Fatal(err)
	}
	if !hasWarning(hook, "could not remove") {
		t.Fatal("failed removal not logged")
	}
}
