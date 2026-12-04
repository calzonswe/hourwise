// Command probe checks, with your own token, which time resolutions Tibber
// and eSett offer and prints the schema details the server needs.
// It never prints the token.
package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
	_ "time/tzdata" // embedded zone database so Europe/Stockholm works in the alpine image
)

var client = &http.Client{Timeout: 20 * time.Second}

var stockholm = mustLoadLocation("Europe/Stockholm")

func mustLoadLocation(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		fmt.Fprintln(os.Stderr, "cannot load time zone:", err)
		os.Exit(1)
	}
	return loc
}

func main() {
	token := strings.TrimSpace(os.Getenv("TIBBER_TOKEN"))
	if token == "" {
		fmt.Fprintln(os.Stderr, "TIBBER_TOKEN is not set (add it to .env)")
		os.Exit(1)
	}

	section("Home field arguments (look for consumption: resolution type)")
	fmt.Println(gql(token, `{ __type(name: "Home") { fields { name args { name type { name kind ofType { name kind } } } } } }`))

	section("Enum values for energy resolution")
	fmt.Println(gql(token, `{ __type(name: "EnergyResolution") { enumValues { name } } }`))

	section("PriceInfo fields and arguments (look for range: resolution, after, first)")
	fmt.Println(gql(token, `{ __type(name: "PriceInfo") { fields { name args { name type { name kind ofType { name kind } } } } } }`))

	section("Consumption node fields (look for unitCost / cost)")
	fmt.Println(gql(token, `{ __type(name: "Consumption") { fields { name } } }`))

	section("Viewer.home argument type")
	fmt.Println(gql(token, `{ __type(name: "Viewer") { fields { name args { name type { name kind ofType { name kind } } } } } }`))

	section("Your homes")
	homesRaw := gqlBody(token, `{ viewer { homes { id meteringPointData { priceAreaCode gridAreaCode } } } }`)
	fmt.Println(homesRaw)

	var homes struct {
		Data struct {
			Viewer struct {
				Homes []struct {
					ID                string
					MeteringPointData struct{ PriceAreaCode, GridAreaCode string }
				}
			}
		}
	}
	if err := json.Unmarshal([]byte(homesRaw), &homes); err != nil || len(homes.Data.Viewer.Homes) == 0 {
		fmt.Println("could not read homes, stopping")
		return
	}
	home := homes.Data.Viewer.Homes[0]

	// Yesterday as a full Europe/Stockholm day, expressed in UTC for the APIs.
	now := time.Now().In(stockholm)
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, stockholm)
	yesterday := midnight.AddDate(0, 0, -1).UTC()
	after := yesterday.Add(-time.Millisecond).Format("2006-01-02T15:04:05.000Z")
	cursor := b64(after)

	for _, res := range []string{"HOURLY", "QUARTER_HOURLY"} {
		section("Consumption sample, resolution " + res)
		q := fmt.Sprintf(`{ viewer { home(id: "%s") { consumption(resolution: %s, after: "%s", first: 8) { nodes { from to consumption unitCost cost } } } } }`, home.ID, res, cursor)
		fmt.Println(gql(token, q))

		section("Price sample, resolution " + res)
		q = fmt.Sprintf(`{ viewer { home(id: "%s") { currentSubscription { priceInfo { range(resolution: %s, after: "%s", first: 8) { nodes { startsAt total } } } } } } }`, home.ID, res, cursor)
		fmt.Println(gql(token, q))
	}

	section("eSett profile sample for your area, yesterday")
	mba := map[string]string{"SE1": "10Y1001A1001A44P", "SE2": "10Y1001A1001A45N", "SE3": "10Y1001A1001A46L", "SE4": "10Y1001A1001A47J"}[home.MeteringPointData.PriceAreaCode]
	if mba == "" {
		fmt.Println("unknown price area, skipping eSett")
		return
	}
	// End is the next Stockholm midnight, so 23h and 25h DST days are right.
	nextMidnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, stockholm).UTC()
	v := url.Values{}
	v.Set("start", yesterday.Format("2006-01-02T15:04:05.000Z"))
	v.Set("end", nextMidnight.Format("2006-01-02T15:04:05.000Z"))
	v.Set("mba", mba)
	v.Set("mga", home.MeteringPointData.GridAreaCode)
	resp, err := client.Get("https://api.opendata.esett.com/EXP18/LoadProfile?" + v.Encode())
	if err != nil {
		fmt.Println("esett error:", err)
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4000))
	fmt.Printf("HTTP %d\n%s\n", resp.StatusCode, body)
}

// gql runs a query and returns "HTTP <status> <body>" for printing.
func gql(token, query string) string {
	status, body := doGQL(token, query)
	return fmt.Sprintf("HTTP %d %s", status, body)
}

// gqlBody runs a query and returns only the response body, for parsing.
func gqlBody(token, query string) string {
	_, body := doGQL(token, query)
	return body
}

func doGQL(token, query string) (int, string) {
	payload, _ := json.Marshal(map[string]string{"query": query})
	req, _ := http.NewRequest(http.MethodPost, "https://api.tibber.com/v1-beta/gql", bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return 0, "request error: " + err.Error()
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 6000))
	return resp.StatusCode, string(body)
}

func section(title string) { fmt.Printf("\n===== %s =====\n", title) }

func b64(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }
