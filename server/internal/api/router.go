// Package api exposes Off-peak's HTTP endpoints.
package api

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/sirupsen/logrus"
)

// Deps are everything the handlers need. Fields are added in Task 13.
type Deps struct {
	Log       logrus.FieldLogger
	StaticDir string
	Version   string
}

type apiError struct {
	Error   string `json:"error"`
	Message string `json:"message,omitempty"`
}

// NewRouter builds the HTTP handler.
func NewRouter(d Deps) http.Handler {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())

	r.GET("/healthz", func(c *gin.Context) { c.String(http.StatusOK, "OK") })
	r.NoRoute(func(c *gin.Context) { serveStatic(c, d.StaticDir) })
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
		serveFile(c, path)
		return
	}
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
