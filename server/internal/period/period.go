// Package period turns "a month" or "the last 32 days" into exact time ranges
// in Swedish time, including daylight saving changes.
package period

import (
	"errors"
	"regexp"
	"time"
	_ "time/tzdata" // embed zone data so the container needs no tzdata package
)

// Stockholm is the time zone all calendar logic uses.
var Stockholm = mustLoad("Europe/Stockholm")

var (
	ErrBadMonth    = errors.New("month must look like 2026-11")
	ErrFutureMonth = errors.New("month is in the future")
	ErrBadDay      = errors.New("day must look like 2026-12-04")
	ErrFutureDay   = errors.New("day is in the future")
)

var monthPattern = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)

// Period is a half-open time range [From, To).
type Period struct {
	From    time.Time
	To      time.Time
	Label   string // "2026-11" or "last32"
	Partial bool   // data may still change (current month, rolling range)
}

// Month returns the calendar month ym ("YYYY-MM") in Stockholm time.
func Month(ym string, now time.Time) (Period, error) {
	if !monthPattern.MatchString(ym) {
		return Period{}, ErrBadMonth
	}
	from, err := time.ParseInLocation("2006-01", ym, Stockholm)
	if err != nil {
		return Period{}, ErrBadMonth
	}
	if from.Year() < 2015 {
		return Period{}, ErrBadMonth
	}
	n := now.In(Stockholm)
	current := time.Date(n.Year(), n.Month(), 1, 0, 0, 0, 0, Stockholm)
	if from.After(current) {
		return Period{}, ErrFutureMonth
	}
	return Period{From: from, To: from.AddDate(0, 1, 0), Label: ym, Partial: from.Equal(current)}, nil
}

// Last32 returns the 32 complete days before today.
func Last32(now time.Time) Period {
	today := startOfDay(now)
	return Period{From: today.AddDate(0, 0, -32), To: today, Label: "last32", Partial: true}
}

var dayPattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// Day returns the Stockholm calendar day d ("YYYY-MM-DD"). Today is allowed,
// later days are not. Yesterday and today are Partial: Tibber may still add
// or correct values.
func Day(d string, now time.Time) (Period, error) {
	if !dayPattern.MatchString(d) {
		return Period{}, ErrBadDay
	}
	from, err := time.ParseInLocation("2006-01-02", d, Stockholm)
	if err != nil || from.Year() < 2015 {
		return Period{}, ErrBadDay
	}
	today := startOfDay(now)
	if from.After(today) {
		return Period{}, ErrFutureDay
	}
	return Period{
		From:    from,
		To:      from.AddDate(0, 0, 1),
		Label:   d,
		Partial: !from.Before(today.AddDate(0, 0, -1)),
	}, nil
}

// Hours is the number of whole hours in the period.
func (p Period) Hours() int { return int(p.To.Sub(p.From) / time.Hour) }

// CompleteDays lists the dates (YYYY-MM-DD) in the period that are fully in the past.
func (p Period) CompleteDays(now time.Time) []string {
	end := p.To
	if today := startOfDay(now); today.Before(end) {
		end = today
	}
	days := []string{}
	for d := p.From.In(Stockholm); d.Before(end); d = d.AddDate(0, 0, 1) {
		days = append(days, d.Format("2006-01-02"))
	}
	return days
}

func startOfDay(t time.Time) time.Time {
	s := t.In(Stockholm)
	return time.Date(s.Year(), s.Month(), s.Day(), 0, 0, 0, 0, Stockholm)
}

func mustLoad(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		panic("cannot load time zone " + name + ": " + err.Error())
	}
	return loc
}
