// Package series holds the time-series types the API returns and the logic
// that brings series with different time steps onto one shared step.
package series

import (
	"fmt"
	"sort"
	"time"
)

type Consumption struct {
	Start time.Time `json:"start"`
	KWh   *float64  `json:"kwh"`
	Cost  *float64  `json:"cost"`
}

type Price struct {
	Start time.Time `json:"start"`
	Total float64   `json:"total"`
}

type Profile struct {
	Start time.Time `json:"start"`
	Value float64   `json:"value"`
}

type Aligned struct {
	Step        time.Duration
	Consumption []Consumption
	Prices      []Price
	Profile     []Profile
}

// Align brings the three series to the coarsest step among the non-empty ones.
// Consumption, cost and profile are summed per step. Prices are averaged,
// weighted by consumption when consumption has the same step as the prices,
// otherwise with equal weights.
func Align(c []Consumption, cStep time.Duration, p []Price, pStep time.Duration, pr []Profile, prStep time.Duration) (Aligned, error) {
	step := time.Duration(0)
	for _, s := range []struct {
		n    int
		step time.Duration
	}{{len(c), cStep}, {len(p), pStep}, {len(pr), prStep}} {
		if s.n == 0 {
			continue
		}
		if s.step != 15*time.Minute && s.step != 30*time.Minute && s.step != time.Hour {
			return Aligned{}, fmt.Errorf("unsupported time step %s", s.step)
		}
		if s.step > step {
			step = s.step
		}
	}
	if step == 0 {
		step = time.Hour
	}

	weights := map[int64]float64{}
	if cStep == pStep {
		for _, x := range c {
			if x.KWh != nil {
				weights[x.Start.Unix()] = *x.KWh
			}
		}
	}

	return Aligned{
		Step:        step,
		Consumption: sumConsumption(c, step),
		Prices:      averagePrices(p, step, weights),
		Profile:     sumProfile(pr, step),
	}, nil
}

// bucket groups items by Start truncated to step, keeping first-seen order.
func bucket[T any](items []T, start func(T) time.Time, step time.Duration) ([]time.Time, map[int64][]T) {
	order := []time.Time{}
	groups := map[int64][]T{}
	for _, it := range items {
		b := start(it).Truncate(step)
		k := b.Unix()
		if _, ok := groups[k]; !ok {
			order = append(order, b)
		}
		groups[k] = append(groups[k], it)
	}
	return order, groups
}

func sumConsumption(c []Consumption, step time.Duration) []Consumption {
	order, groups := bucket(c, func(x Consumption) time.Time { return x.Start }, step)
	out := make([]Consumption, 0, len(order))
	for _, b := range order {
		var kwh, cost *float64
		for _, x := range groups[b.Unix()] {
			kwh = addPtr(kwh, x.KWh)
			cost = addPtr(cost, x.Cost)
		}
		out = append(out, Consumption{Start: b, KWh: kwh, Cost: cost})
	}
	return out
}

func averagePrices(p []Price, step time.Duration, weights map[int64]float64) []Price {
	order, groups := bucket(p, func(x Price) time.Time { return x.Start }, step)
	out := make([]Price, 0, len(order))
	for _, b := range order {
		items := groups[b.Unix()]
		var wSum, wTotal, plain float64
		for _, x := range items {
			plain += x.Total
			if w, ok := weights[x.Start.Unix()]; ok {
				wSum += w * x.Total
				wTotal += w
			}
		}
		total := plain / float64(len(items))
		if wTotal > 0 {
			total = wSum / wTotal
		}
		out = append(out, Price{Start: b, Total: total})
	}
	return out
}

func sumProfile(pr []Profile, step time.Duration) []Profile {
	order, groups := bucket(pr, func(x Profile) time.Time { return x.Start }, step)
	out := make([]Profile, 0, len(order))
	for _, b := range order {
		var v float64
		for _, x := range groups[b.Unix()] {
			v += x.Value
		}
		out = append(out, Profile{Start: b, Value: v})
	}
	return out
}

func addPtr(acc, v *float64) *float64 {
	if v == nil {
		return acc
	}
	if acc == nil {
		x := *v
		return &x
	}
	x := *acc + *v
	return &x
}

// MissingDays returns the entries of days (YYYY-MM-DD in loc) that have no
// consumption value at all.
func MissingDays(days []string, c []Consumption, loc *time.Location) []string {
	have := map[string]bool{}
	for _, x := range c {
		if x.KWh != nil {
			have[x.Start.In(loc).Format("2006-01-02")] = true
		}
	}
	missing := []string{}
	for _, d := range days {
		if !have[d] {
			missing = append(missing, d)
		}
	}
	return missing
}

// ResolutionName is the ISO-8601 name of a step as used in the API.
func ResolutionName(step time.Duration) string {
	if step == 15*time.Minute {
		return "PT15M"
	}
	return "PT1H"
}

// Correction records one profile value that SmoothSpikes replaced, so the
// app can tell the user exactly what was changed.
type Correction struct {
	Start       time.Time `json:"start"`
	Original    float64   `json:"original"`
	Replacement float64   `json:"replacement"`
}

// spikeFactor: a value this many times the median of its own day is treated
// as a publishing error. Real household load varies about 1.5x within a day;
// the error seen live was about 150x.
const spikeFactor = 5

// SmoothSpikes replaces obvious errors in a load profile: values above
// spikeFactor times the median of the same day (in loc). Each is replaced by
// the average of its nearest normal neighbours (one side if at an edge). The
// input is not modified. Zero (not yet published) days are left alone.
func SmoothSpikes(pr []Profile, loc *time.Location) ([]Profile, []Correction) {
	byDay := map[string][]float64{}
	for _, x := range pr {
		if x.Value > 0 {
			d := x.Start.In(loc).Format("2006-01-02")
			byDay[d] = append(byDay[d], x.Value)
		}
	}
	median := map[string]float64{}
	for d, v := range byDay {
		s := append([]float64(nil), v...)
		sort.Float64s(s)
		median[d] = s[len(s)/2]
	}
	spike := make([]bool, len(pr))
	for i, x := range pr {
		m := median[x.Start.In(loc).Format("2006-01-02")]
		spike[i] = m > 0 && x.Value > spikeFactor*m
	}

	out := append([]Profile(nil), pr...)
	fixes := []Correction{}
	for i := range pr {
		if !spike[i] {
			continue
		}
		var sum float64
		var n int
		for j := i - 1; j >= 0; j-- {
			if !spike[j] {
				sum, n = sum+pr[j].Value, n+1
				break
			}
		}
		for j := i + 1; j < len(pr); j++ {
			if !spike[j] {
				sum, n = sum+pr[j].Value, n+1
				break
			}
		}
		if n == 0 {
			continue
		}
		out[i].Value = sum / float64(n)
		fixes = append(fixes, Correction{Start: pr[i].Start, Original: pr[i].Value, Replacement: out[i].Value})
	}
	return out, fixes
}

// Within keeps the items whose start lies in [from, to). Tibber returns its
// earliest data when asked for a period before the account's history.
func Within[T any](items []T, start func(T) time.Time, from, to time.Time) []T {
	out := make([]T, 0, len(items))
	for _, x := range items {
		if s := start(x); !s.Before(from) && s.Before(to) {
			out = append(out, x)
		}
	}
	return out
}
