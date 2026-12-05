// Package series holds the time-series types the API returns and the logic
// that brings series with different time steps onto one shared step.
package series

import (
	"fmt"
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
