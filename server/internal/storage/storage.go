// Package storage keeps the household's data on disk: one JSON file per home
// and month, written so that a power cut never leaves a half-written file.
package storage

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/sirupsen/logrus"
)

const formatVersion = 1

var (
	homeRe     = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)
	monthRe    = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)
	ErrBadHome = errors.New("invalid home id or month")
)

func ValidHomeID(id string) bool { return homeRe.MatchString(id) }

type Settings struct {
	Version         int               `json:"version"`
	Enabled         bool              `json:"enabled"`
	FirstEmptyMonth map[string]string `json:"firstEmptyMonth,omitempty"`
}

type Month struct {
	Version   int             `json:"version"`
	Home      string          `json:"home"`
	Month     string          `json:"month"`
	FetchedAt time.Time       `json:"fetchedAt"`
	Settled   bool            `json:"settled"`
	Response  json.RawMessage `json:"response"`
}

type Stats struct {
	Months      int
	First, Last string
	Bytes       int64
}

type Store struct {
	dir string
	log logrus.FieldLogger
	mu  sync.Mutex // one writer at a time; reads of other files are fine
}

func Open(dir string, log logrus.FieldLogger) (*Store, error) {
	if err := os.MkdirAll(filepath.Join(dir, "homes"), 0o700); err != nil {
		return nil, fmt.Errorf("cannot create %s: %w", dir, err)
	}
	// Leftovers from a power cut mid-write.
	if err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			log.Warnf("cannot check %s for unfinished files: %v", p, err)
			return nil
		}
		if !d.IsDir() && strings.HasSuffix(p, ".tmp") {
			log.Warnf("removing unfinished file %s", p)
			if err := os.Remove(p); err != nil {
				log.Warnf("could not remove unfinished file %s: %v", p, err)
			}
		}
		return nil
	}); err != nil {
		log.Warnf("cannot look for unfinished files in %s: %v", dir, err)
	}
	return &Store{dir: dir, log: log}, nil
}

func (s *Store) monthPath(home, ym string) (string, error) {
	if !ValidHomeID(home) || !monthRe.MatchString(ym) {
		return "", ErrBadHome
	}
	return filepath.Join(s.dir, "homes", home, ym+".json"), nil
}

func (s *Store) Settings() (Settings, error) {
	b, err := os.ReadFile(filepath.Join(s.dir, "settings.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return Settings{Version: formatVersion}, nil
	}
	if err != nil {
		return Settings{}, err
	}
	var st Settings
	if err := json.Unmarshal(b, &st); err != nil {
		return Settings{}, fmt.Errorf("settings.json is unreadable: %w", err)
	}
	return st, nil
}

func (s *Store) SaveSettings(st Settings) error {
	st.Version = formatVersion
	b, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.writeAtomic(filepath.Join(s.dir, "settings.json"), b)
}

func (s *Store) ReadMonth(home, ym string) (Month, bool) {
	p, err := s.monthPath(home, ym)
	if err != nil {
		return Month{}, false
	}
	b, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) {
		return Month{}, false
	}
	if err != nil {
		s.log.Warnf("cannot read %s: %v", p, err)
		return Month{}, false
	}
	m, err := parseMonth(b, home, ym)
	if err != nil {
		s.setAside(p, home, ym)
		return Month{}, false
	}
	if m.Version != formatVersion {
		s.log.Warnf("%s has unknown format version %d; it will be downloaded again", p, m.Version)
		return Month{}, false
	}
	return m, true
}

// parseMonth checks that b is a month file for home/ym. It does not check
// the format version; the caller does that.
func parseMonth(b []byte, home, ym string) (Month, error) {
	var m Month
	if err := json.Unmarshal(b, &m); err != nil {
		return Month{}, err
	}
	if m.Home != home || m.Month != ym {
		return Month{}, fmt.Errorf("file holds %q/%q, expected %q/%q", m.Home, m.Month, home, ym)
	}
	return m, nil
}

// setAside moves a bad month file to .corrupt. It takes the lock and checks
// the file again first, because a writer may have replaced it with a good
// one since ReadMonth looked at it.
func (s *Store) setAside(p, home, ym string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err == nil {
		if _, perr := parseMonth(b, home, ym); perr == nil {
			return
		}
	}
	if err := os.Rename(p, p+".corrupt"); err != nil {
		s.log.Warnf("%s is unreadable and could not be renamed to .corrupt (%v); it is ignored and will be downloaded again", p, err)
		return
	}
	s.log.Warnf("%s is unreadable; renamed to .corrupt and will be downloaded again", p)
}

// SetAsideMonth moves a month file whose content the caller cannot use to
// .corrupt, so it is downloaded again. A missing file is not an error.
func (s *Store) SetAsideMonth(home, ym string) error {
	p, err := s.monthPath(home, ym)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.Rename(p, p+".corrupt"); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func (s *Store) WriteMonth(m Month) error {
	p, err := s.monthPath(m.Home, m.Month)
	if err != nil {
		return err
	}
	m.Version = formatVersion
	b, err := json.Marshal(m)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	return s.writeAtomic(p, b)
}

// removeTmp deletes an unfinished temporary file; a failure is only logged,
// because leftover .tmp files are cleaned up at the next start.
func (s *Store) removeTmp(tmp string) {
	if err := os.Remove(tmp); err != nil && !errors.Is(err, fs.ErrNotExist) {
		s.log.Warnf("could not remove unfinished file %s (it is removed at the next start): %v", tmp, err)
	}
}

// writeAtomic writes to p.tmp, flushes it, renames it over p and flushes the
// folder, so a reader sees either the old or the new file.
func (s *Store) writeAtomic(p string, b []byte) error {
	tmp := p + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(b); err != nil {
		f.Close()
		s.removeTmp(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		s.removeTmp(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		s.removeTmp(tmp)
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		s.removeTmp(tmp)
		return err
	}
	// The file itself is safe now; a failed folder flush only means the
	// rename might not survive a power cut, so it is a warning.
	d, err := os.Open(filepath.Dir(p))
	if err != nil {
		s.log.Warnf("cannot open folder of %s to flush it: %v", p, err)
		return nil
	}
	if err := d.Sync(); err != nil {
		s.log.Warnf("cannot flush folder of %s: %v", p, err)
	}
	d.Close()
	return nil
}

func (s *Store) monthFiles() ([]string, error) {
	return filepath.Glob(filepath.Join(s.dir, "homes", "*", "*.json"))
}

func (s *Store) DeleteMonths() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	files, err := s.monthFiles()
	if err != nil {
		return 0, err
	}
	n := 0
	for _, f := range files {
		if err := os.Remove(f); err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}

func (s *Store) Stats() (Stats, error) {
	files, err := s.monthFiles()
	if err != nil {
		return Stats{}, err
	}
	var st Stats
	for _, f := range files {
		info, err := os.Stat(f)
		if err != nil {
			s.log.Warnf("statistics skip %s: %v", f, err)
			continue
		}
		ym := strings.TrimSuffix(filepath.Base(f), ".json")
		st.Months++
		st.Bytes += info.Size()
		if st.First == "" || ym < st.First {
			st.First = ym
		}
		if ym > st.Last {
			st.Last = ym
		}
	}
	return st, nil
}

// HomeIDs lists the homes that have at least one saved month, sorted. Folder
// names that are not valid home IDs are ignored. It is used to show saved
// data when Tibber cannot be asked for the home list (e.g. a restart during
// an outage).
func (s *Store) HomeIDs() ([]string, error) {
	entries, err := os.ReadDir(filepath.Join(s.dir, "homes"))
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, e := range entries {
		if !e.IsDir() || !ValidHomeID(e.Name()) {
			continue
		}
		files, err := filepath.Glob(filepath.Join(s.dir, "homes", e.Name(), "*.json"))
		if err != nil {
			return nil, err
		}
		if len(files) > 0 {
			ids = append(ids, e.Name())
		}
	}
	sort.Strings(ids)
	return ids, nil
}

func (s *Store) SavedMonths(home string) ([]Month, error) {
	if !ValidHomeID(home) {
		return nil, ErrBadHome
	}
	files, err := filepath.Glob(filepath.Join(s.dir, "homes", home, "*.json"))
	if err != nil {
		return nil, err
	}
	sort.Strings(files)
	var out []Month
	for _, f := range files {
		if m, ok := s.ReadMonth(home, strings.TrimSuffix(filepath.Base(f), ".json")); ok {
			out = append(out, m)
		}
	}
	return out, nil
}
