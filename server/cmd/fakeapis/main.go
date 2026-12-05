// Command fakeapis imitates Tibber and eSett with deterministic data so the
// UI can be checked in a browser without a real token. Test use only.
package main

import (
	"encoding/base64"
	"encoding/json"
	"log"
	"math"
	"net/http"
	"strings"
	"time"
)

const timeLayout = "2006-01-02T15:04:05.000Z"

var stockholm = mustLoc("Europe/Stockholm")

func mustLoc(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		log.Fatalf("cannot load time zone %s: %v", name, err)
	}
	return loc
}

func main() {
	http.HandleFunc("/gql", gql)
	http.HandleFunc("/EXP18/LoadProfile", profile)
	log.Println("fake APIs on :9000")
	log.Fatal(http.ListenAndServe(":9000", nil))
}

type req struct {
	Query     string         `json:"query"`
	Variables map[string]any `json:"variables"`
}

func gql(w http.ResponseWriter, r *http.Request) {
	var q req
	if err := json.NewDecoder(r.Body).Decode(&q); err != nil {
		log.Printf("bad request body: %v", err)
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	switch {
	case strings.Contains(q.Query, "homes"):
		w.Write([]byte(`{"data":{"viewer":{"homes":[{"id":"demo-home","address":{"address1":"Exempelgatan 1","postalCode":"753 10","city":"Uppsala"},"meteringPointData":{"priceAreaCode":"SE3","gridAreaCode":"UPP"}}]}}}`))
	case strings.Contains(q.Query, "consumption"):
		from, n := rangeOf(q)
		nodes := []map[string]any{}
		for i := 0; i < n; i++ {
			t := from.Add(time.Duration(i) * time.Hour)
			if t.Add(time.Hour).After(time.Now()) {
				break
			}
			kwh := homeKWh(t)
			nodes = append(nodes, map[string]any{"from": t.In(stockholm).Format(time.RFC3339), "consumption": round(kwh, 3), "cost": round(kwh*price(t), 4)})
		}
		writeData(w, map[string]any{"viewer": map[string]any{"home": map[string]any{"consumption": map[string]any{"nodes": nodes}}}})
	default:
		from, n := rangeOf(q)
		nodes := []map[string]any{}
		step := time.Hour
		if strings.Contains(q.Query, "QUARTER_HOURLY") {
			step = 15 * time.Minute
		}
		for i := 0; i < n; i++ {
			t := from.Add(time.Duration(i) * step)
			if t.After(time.Now().Add(24 * time.Hour)) {
				break
			}
			v := price(t)
			if step < time.Hour {
				// Quarter-hour prices swing a little within the hour, as on the real market.
				v = math.Max(0.05, v+0.08*math.Sin(float64(t.In(stockholm).Minute())/60*2*math.Pi))
			}
			nodes = append(nodes, map[string]any{"startsAt": t.In(stockholm).Format(time.RFC3339), "total": round(v, 4)})
		}
		writeData(w, map[string]any{"viewer": map[string]any{"home": map[string]any{"currentSubscription": map[string]any{"priceInfoRange": map[string]any{"nodes": nodes}}}}})
	}
}

func profile(w http.ResponseWriter, r *http.Request) {
	start, err1 := time.Parse(timeLayout, r.URL.Query().Get("start"))
	end, err2 := time.Parse(timeLayout, r.URL.Query().Get("end"))
	if err1 != nil || err2 != nil {
		log.Printf("bad profile range: %v %v", err1, err2)
		http.Error(w, "bad range", http.StatusBadRequest)
		return
	}
	rows := []map[string]any{}
	// eSett publishes complete days only, so stop at the start of today.
	n := time.Now().In(stockholm)
	today := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, stockholm)
	for t := start; t.Before(end) && t.Before(today); t = t.Add(time.Hour) {
		l := t.In(stockholm)
		h := float64(l.Hour())
		// Evening peak plus a smaller morning peak; weekends are flatter.
		shape := 1000 + 450*math.Sin((h-13)/24*2*math.Pi) + 150*math.Sin((h-6)/12*2*math.Pi)
		if wd := l.Weekday(); wd == time.Saturday || wd == time.Sunday {
			shape *= 0.92
		}
		// Same shape as live eSett: local time without zone, plus UTC.
		rows = append(rows, map[string]any{"timestamp": t.In(stockholm).Format("2006-01-02T15:04:05"), "timestampUTC": t.UTC().Format(time.RFC3339), "quantity": -round(shape, 1)})
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(rows)
}

// noise is a deterministic pseudo-random value in [-1, 1) for a given hour.
func noise(t time.Time) float64 {
	x := uint64(t.Unix()/3600) * 2654435761
	x ^= x >> 15
	x *= 2246822519
	x ^= x >> 13
	return float64(x%2000)/1000 - 1
}

func homeKWh(t time.Time) float64 {
	l := t.In(stockholm)
	h := float64(l.Hour())
	day := math.Sin(float64(l.YearDay()) * 0.9) // day-to-day swing
	kwh := 0.45 + 0.15*day + 0.55*math.Max(0, math.Sin((h-15)/24*2*math.Pi)) + 0.3*boolF(h >= 6 && h < 9) + 0.12*noise(t)
	if wd := l.Weekday(); wd == time.Saturday || wd == time.Sunday {
		kwh += 0.2
	}
	return math.Max(0.05, kwh)
}

func price(t time.Time) float64 {
	l := t.In(stockholm)
	h := float64(l.Hour())
	return math.Max(0.05, 0.9+0.6*math.Sin((h-11)/24*2*math.Pi)+0.25*math.Sin(float64(l.YearDay())*0.7)+0.05*noise(t))
}

func rangeOf(q req) (time.Time, int) {
	after, _ := q.Variables["after"].(string)
	raw, _ := base64.StdEncoding.DecodeString(after)
	from, err := time.Parse(timeLayout, string(raw))
	if err != nil {
		log.Printf("bad after cursor %q: %v", after, err)
		from = time.Now().Add(-30 * 24 * time.Hour)
	}
	// Like live Tibber: start at the slot that contains the cursor.
	from = from.Truncate(time.Hour)
	n, _ := q.Variables["first"].(float64)
	return from, int(n)
}

func writeData(w http.ResponseWriter, data any) {
	json.NewEncoder(w).Encode(map[string]any{"data": data})
}

func round(v float64, places int) float64 {
	p := math.Pow(10, float64(places))
	return math.Round(v*p) / p
}

func boolF(b bool) float64 {
	if b {
		return 1
	}
	return 0
}
