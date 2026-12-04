package period

import (
	"errors"
	"reflect"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 4, 15, 30, 0, 0, Stockholm)

func TestMonthBoundariesInStockholm(t *testing.T) {
	p, err := Month("2026-11", now)
	if err != nil {
		t.Fatal(err)
	}
	if !p.From.Equal(time.Date(2026, 10, 31, 23, 0, 0, 0, time.UTC)) {
		t.Fatalf("from = %s", p.From.UTC())
	}
	if !p.To.Equal(time.Date(2026, 11, 30, 23, 0, 0, 0, time.UTC)) {
		t.Fatalf("to = %s", p.To.UTC())
	}
	if p.Label != "2026-11" || p.Partial || p.Hours() != 720 {
		t.Fatalf("unexpected %+v hours=%d", p, p.Hours())
	}
}

func TestOctoberHas745HoursBecauseOfDST(t *testing.T) {
	p, _ := Month("2026-10", now)
	if p.Hours() != 745 {
		t.Fatalf("hours = %d", p.Hours())
	}
	m, _ := Month("2026-03", now)
	if m.Hours() != 743 {
		t.Fatalf("march hours = %d", m.Hours())
	}
}

func TestCurrentMonthIsPartial(t *testing.T) {
	p, err := Month("2026-12", now)
	if err != nil || !p.Partial {
		t.Fatalf("p=%+v err=%v", p, err)
	}
	want := []string{"2026-12-01", "2026-12-02", "2026-12-03"}
	if got := p.CompleteDays(now); !reflect.DeepEqual(got, want) {
		t.Fatalf("complete days = %v", got)
	}
}

func TestMonthValidation(t *testing.T) {
	for _, bad := range []string{"", "2026-13", "2026-1", "26-11", "2026-11-01", "abcd-ef", "2014-12", "0001-01"} {
		if _, err := Month(bad, now); !errors.Is(err, ErrBadMonth) {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
	if _, err := Month("2027-01", now); !errors.Is(err, ErrFutureMonth) {
		t.Fatalf("future: err = %v", err)
	}
}

func TestLast32(t *testing.T) {
	p := Last32(now)
	if !p.To.Equal(time.Date(2026, 12, 4, 0, 0, 0, 0, Stockholm)) {
		t.Fatalf("to = %s", p.To)
	}
	if !p.From.Equal(time.Date(2026, 11, 2, 0, 0, 0, 0, Stockholm)) {
		t.Fatalf("from = %s", p.From)
	}
	if p.Label != "last32" || !p.Partial || len(p.CompleteDays(now)) != 32 {
		t.Fatalf("unexpected %+v days=%d", p, len(p.CompleteDays(now)))
	}
}

func TestCompleteDaysForPastMonth(t *testing.T) {
	p, _ := Month("2026-10", now)
	days := p.CompleteDays(now)
	if len(days) != 31 || days[0] != "2026-10-01" || days[30] != "2026-10-31" {
		t.Fatalf("days = %v", days)
	}
}
