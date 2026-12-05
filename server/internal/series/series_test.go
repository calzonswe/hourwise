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

// Seen live: eSett published one quarter-hour of 800.9 for grid area VBG on
// 2026-11-30 00:00 where its neighbours were about 5.5.
func TestSmoothSpikesReplacesObviousErrors(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Stockholm")
	start := time.Date(2026, 11, 30, 0, 0, 0, 0, loc)
	var pr []Profile
	for i := 0; i < 96; i++ {
		pr = append(pr, Profile{Start: start.Add(time.Duration(i) * 15 * time.Minute), Value: 5 + float64(i%8)*0.1})
	}
	pr[0].Value = 800.92192
	pr[50].Value = 900 // a second spike the same day, mid-day

	got, fixes := SmoothSpikes(pr, loc)
	if len(fixes) != 2 {
		t.Fatalf("fixes = %+v", fixes)
	}
	// First point has no left neighbour: use the right one.
	if fixes[0].Original != 800.92192 || !fixes[0].Start.Equal(start) || got[0].Value != pr[1].Value || fixes[0].Replacement != pr[1].Value {
		t.Fatalf("fix 0 = %+v, value %v", fixes[0], got[0].Value)
	}
	if want := (pr[49].Value + pr[51].Value) / 2; got[50].Value != want || fixes[1].Replacement != want {
		t.Fatalf("fix 1 = %+v, value %v, want %v", fixes[1], got[50].Value, want)
	}
	if pr[0].Value != 800.92192 {
		t.Fatal("input slice was modified")
	}
}

func TestSmoothSpikesLeavesNormalDataAlone(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Stockholm")
	start := time.Date(2026, 11, 30, 0, 0, 0, 0, loc)
	var pr []Profile
	for i := 0; i < 24; i++ {
		// A real evening peak is about 1.5x the night; that is not an error.
		v := 19.0
		if i >= 16 && i <= 19 {
			v = 29
		}
		pr = append(pr, Profile{Start: start.Add(time.Duration(i) * time.Hour), Value: v})
	}
	// Zero-filled (not yet published) days must not trip anything either.
	for i := 0; i < 24; i++ {
		pr = append(pr, Profile{Start: start.Add(time.Duration(24+i) * time.Hour), Value: 0})
	}
	got, fixes := SmoothSpikes(pr, loc)
	if len(fixes) != 0 || len(got) != len(pr) {
		t.Fatalf("fixes = %+v", fixes)
	}
}
