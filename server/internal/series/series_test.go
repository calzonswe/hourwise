package series

import (
	"reflect"
	"testing"
	"time"
)

func f(v float64) *float64 { return &v }

var t0 = time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)

func at(min int) time.Time { return t0.Add(time.Duration(min) * time.Minute) }

func TestAlignSameStepIsUnchanged(t *testing.T) {
	c := []Consumption{{Start: at(0), KWh: f(1), Cost: f(2)}}
	p := []Price{{Start: at(0), Total: 2}}
	pr := []Profile{{Start: at(0), Value: 10}}
	a, err := Align(c, time.Hour, p, time.Hour, pr, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if a.Step != time.Hour || !reflect.DeepEqual(a.Consumption, c) || !reflect.DeepEqual(a.Prices, p) || !reflect.DeepEqual(a.Profile, pr) {
		t.Fatalf("got %+v", a)
	}
}

func TestAlignQuarterConsumptionToHourlyProfile(t *testing.T) {
	c := []Consumption{
		{Start: at(0), KWh: f(1), Cost: f(1)},
		{Start: at(15), KWh: f(3), Cost: f(6)},
		{Start: at(30), KWh: nil, Cost: nil},
		{Start: at(45), KWh: f(0), Cost: f(0)},
	}
	p := []Price{{Start: at(0), Total: 1}, {Start: at(15), Total: 2}, {Start: at(30), Total: 5}, {Start: at(45), Total: 4}}
	pr := []Profile{{Start: at(0), Value: 100}}
	a, err := Align(c, 15*time.Minute, p, 15*time.Minute, pr, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if a.Step != time.Hour || len(a.Consumption) != 1 || len(a.Prices) != 1 {
		t.Fatalf("got %+v", a)
	}
	if *a.Consumption[0].KWh != 4 || *a.Consumption[0].Cost != 7 {
		t.Fatalf("consumption %+v", a.Consumption[0])
	}
	// weighted by consumption: (1*1 + 2*3 + 5*0 + 4*0) / 4 = 1.75
	if a.Prices[0].Total != 1.75 {
		t.Fatalf("price = %v", a.Prices[0].Total)
	}
}

func TestAlignPricesWithoutConsumptionUseEqualWeights(t *testing.T) {
	p := []Price{{Start: at(0), Total: 1}, {Start: at(15), Total: 2}, {Start: at(30), Total: 3}, {Start: at(45), Total: 6}}
	c := []Consumption{{Start: at(0), KWh: f(1), Cost: f(3)}}
	a, err := Align(c, time.Hour, p, 15*time.Minute, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if a.Prices[0].Total != 3 {
		t.Fatalf("price = %v", a.Prices[0].Total)
	}
	if len(a.Profile) != 0 {
		t.Fatalf("profile should stay empty: %+v", a.Profile)
	}
}

func TestAllNilBucketStaysNil(t *testing.T) {
	c := []Consumption{{Start: at(0)}, {Start: at(15)}, {Start: at(30)}, {Start: at(45)}}
	a, _ := Align(c, 15*time.Minute, nil, 0, nil, 0)
	if a.Consumption[0].KWh != nil || a.Consumption[0].Cost != nil {
		t.Fatalf("expected nil, got %+v", a.Consumption[0])
	}
}

func TestAlignRejectsOddSteps(t *testing.T) {
	if _, err := Align([]Consumption{{Start: at(0)}}, 7*time.Minute, nil, 0, nil, 0); err == nil {
		t.Fatal("expected error for 7 minute step")
	}
}

func TestMissingDays(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Stockholm")
	c := []Consumption{
		{Start: time.Date(2026, 11, 1, 10, 0, 0, 0, loc), KWh: f(1)},
		{Start: time.Date(2026, 11, 2, 10, 0, 0, 0, loc), KWh: nil},
	}
	got := MissingDays([]string{"2026-11-01", "2026-11-02", "2026-11-03"}, c, loc)
	if !reflect.DeepEqual(got, []string{"2026-11-02", "2026-11-03"}) {
		t.Fatalf("got %v", got)
	}
}

func TestResolutionName(t *testing.T) {
	if ResolutionName(15*time.Minute) != "PT15M" || ResolutionName(time.Hour) != "PT1H" {
		t.Fatal("wrong names")
	}
}
