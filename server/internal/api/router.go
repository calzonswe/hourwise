// Package api exposes Hourwise's HTTP endpoints.
package api

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/calzonswe/hourwise/server/internal/cache"
	"github.com/calzonswe/hourwise/server/internal/series"
	"github.com/calzonswe/hourwise/server/internal/storage"
	"github.com/calzonswe/hourwise/server/internal/tibber"
	"github.com/gin-gonic/gin"
	"github.com/sirupsen/logrus"
)

// TibberAPI is the part of the Tibber client the handlers use.
type TibberAPI interface {
	Homes(ctx context.Context) ([]tibber.Home, error)
	Consumption(ctx context.Context, homeID string, from time.Time, count int, res tibber.Resolution) ([]series.Consumption, error)
	Prices(ctx context.Context, homeID string, from time.Time, count int, res tibber.Resolution) ([]series.Price, error)
}

// EsettAPI is the part of the eSett client the handlers use.
type EsettAPI interface {
	Profile(ctx context.Context, priceArea, gridArea string, from, to time.Time) ([]series.Profile, time.Duration, error)
}

// Deps are everything the handlers need.
type Deps struct {
	Tibber          TibberAPI
	Esett           EsettAPI
	Cache           *cache.Cache
	Log             logrus.FieldLogger
	Now             func() time.Time
	TokenConfigured bool
	Resolution      tibber.Resolution
	StaticDir       string
	Version         string
	// Store is nil when local storage is unavailable.
	Store            *storage.Store
	SettingsPassword string
}

type apiError struct {
	Error   string `json:"error"`
	Message string `json:"message,omitempty"`
}

// NewRouter builds the HTTP handler. It is shorthand for New(d).Handler().
func NewRouter(d Deps) http.Handler { return New(d).Handler() }

func newRouter(h *handlers) http.Handler {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())
	r.Use(func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Referrer-Policy", "no-referrer")
		c.Next()
	})

	r.GET("/healthz", func(c *gin.Context) { c.String(http.StatusOK, "OK") })
	r.GET("/api/status", h.status)
	r.GET("/api/homes", h.homes)
	r.GET("/api/period", h.period)
	r.GET("/api/prices", h.dayPrices)
	r.GET("/api/storage", h.getStorage)
	r.PUT("/api/storage", h.putStorage)
	r.DELETE("/api/storage/data", h.deleteStorageData)
	r.NoRoute(func(c *gin.Context) { serveStatic(c, h.d.StaticDir) })
	return r
}

// serveStatic serves files from the built web page and falls back to
// index.html so client-side URLs survive a reload.
func serveStatic(c *gin.Context, dir string) {
	if strings.HasPrefix(c.Request.URL.Path, "/api/") || dir == "" {
		c.JSON(http.StatusNotFound, apiError{Error: "not_found"})
		return
	}
	// Clean against "/" so ".." can never leave dir.
	rel := filepath.Clean("/" + c.Request.URL.Path)
	path := filepath.Join(dir, rel)
	if info, err := os.Stat(path); err == nil && !info.IsDir() {
		if strings.HasPrefix(rel, "/assets/") {
			// Built asset names contain a content hash, so they never change.
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		} else if rel == "/index.html" {
			c.Header("Cache-Control", "no-cache")
		}
		serveFile(c, path)
		return
	}
	if strings.HasPrefix(rel, "/assets/") {
		// A missing asset must not turn into the web page (it would be
		// cached and parsed as script).
		c.JSON(http.StatusNotFound, apiError{Error: "not_found"})
		return
	}
	// index.html is what points at the current assets, so it must be
	// re-checked on every load.
	c.Header("Cache-Control", "no-cache")
	serveFile(c, filepath.Join(dir, "index.html"))
}

// serveFile writes one file. It avoids http.ServeFile (and so gin's c.File),
// which answers 400 to any request path containing "..", and which redirects
// "/index.html" to "./".
func serveFile(c *gin.Context, path string) {
	f, err := os.Open(path)
	if err != nil {
		c.JSON(http.StatusNotFound, apiError{Error: "not_found"})
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.IsDir() {
		c.JSON(http.StatusNotFound, apiError{Error: "not_found"})
		return
	}
	http.ServeContent(c.Writer, c.Request, info.Name(), info.ModTime(), f)
}
