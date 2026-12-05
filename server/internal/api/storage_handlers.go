package api

import (
	"crypto/subtle"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// maxSettingsBody is the largest PUT /api/storage body accepted (1 KB).
const maxSettingsBody = 1 << 10

// passwordDelay slows down every wrong password so guessing is impractical.
// Tests set it to 0.
var passwordDelay = time.Second

type storageResponse struct {
	Available        bool       `json:"available"`
	Enabled          bool       `json:"enabled"`
	PasswordRequired bool       `json:"passwordRequired"`
	Months           int        `json:"months"`
	FirstMonth       string     `json:"firstMonth,omitempty"`
	LastMonth        string     `json:"lastMonth,omitempty"`
	Bytes            int64      `json:"bytes"`
	Downloading      *Progress  `json:"downloading"`
	LastUpdate       *time.Time `json:"lastUpdate"`
	LastError        *PassError `json:"lastError"`
	WriteError       string     `json:"writeError,omitempty"`
}

// checkPassword answers true when no password is set or the header matches.
// The browser sends the password percent-encoded (so any character survives
// the header); surrounding spaces are ignored, as they are for the value in
// .env. A header that cannot be decoded counts as a wrong password. On
// failure it has already written the 403 answer. The password itself is
// never logged.
func (h *handlers) checkPassword(c *gin.Context) bool {
	want := h.d.SettingsPassword
	if want == "" {
		return true
	}
	got, err := url.PathUnescape(c.GetHeader("X-Settings-Password"))
	if err == nil && subtle.ConstantTimeCompare([]byte(strings.TrimSpace(got)), []byte(want)) == 1 {
		return true
	}
	time.Sleep(passwordDelay)
	h.d.Log.Warn("wrong settings password")
	c.JSON(http.StatusForbidden, apiError{Error: "wrong_password"})
	return false
}

// checkOrigin refuses a changing request whose Origin header names another
// host than the one the request was sent to: a request sent by a page from
// another website. It does NOT stop DNS rebinding: there the foreign page's
// name points at this server, so Origin and Host carry the same (foreign)
// name and match. Only SETTINGS_PASSWORD protects against that. Requests
// without Origin (curl, scripts) pass. A reverse proxy must forward the
// original Host header for this to work. On failure it has already written
// the 403 answer.
func (h *handlers) checkOrigin(c *gin.Context) bool {
	origin := c.GetHeader("Origin")
	if origin == "" {
		return true
	}
	if u, err := url.Parse(origin); err == nil && u.Host != "" && strings.EqualFold(u.Host, c.Request.Host) {
		return true
	}
	h.d.Log.Warnf("refused %s %s: Origin %q does not match Host %q", c.Request.Method, c.Request.URL.Path, origin, c.Request.Host)
	c.JSON(http.StatusForbidden, apiError{Error: "bad_origin"})
	return false
}

func (h *handlers) storageStatus() storageResponse {
	resp := storageResponse{PasswordRequired: h.d.SettingsPassword != ""}
	if h.d.Store == nil {
		return resp
	}
	resp.Available = true
	resp.Enabled = h.settings().Enabled
	if stats, err := h.d.Store.Stats(); err != nil {
		h.d.Log.Errorf("cannot read storage statistics: %v", err)
	} else {
		resp.Months, resp.FirstMonth, resp.LastMonth, resp.Bytes = stats.Months, stats.First, stats.Last, stats.Bytes
	}
	col := h.collectorStatus()
	resp.Downloading, resp.LastUpdate, resp.LastError, resp.WriteError = col.Downloading, col.LastUpdate, col.LastError, col.WriteError
	return resp
}

func (h *handlers) getStorage(c *gin.Context) {
	c.JSON(http.StatusOK, h.storageStatus())
}

func (h *handlers) putStorage(c *gin.Context) {
	if !h.checkOrigin(c) || !h.checkPassword(c) {
		return
	}
	if h.d.Store == nil {
		c.JSON(http.StatusServiceUnavailable, apiError{Error: "storage_unavailable"})
		return
	}
	if !strings.HasPrefix(c.GetHeader("Content-Type"), "application/json") {
		c.JSON(http.StatusUnsupportedMediaType, apiError{Error: "bad_request"})
		return
	}
	// The body is one small JSON object; anything larger is refused before
	// it is decoded (reachable without a password when none is set).
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxSettingsBody)
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.Enabled == nil {
		c.JSON(http.StatusBadRequest, apiError{Error: "bad_request"})
		return
	}

	h.stMu.Lock()
	next := h.st
	next.Enabled = *body.Enabled // FirstEmptyMonth is kept
	err := h.d.Store.SaveSettings(next)
	if err == nil {
		h.st = next
	}
	h.stMu.Unlock()
	if err != nil {
		h.d.Log.Errorf("cannot save storage settings: %v", err)
		c.JSON(http.StatusInternalServerError, apiError{Error: "storage_write_failed"})
		return
	}

	if *body.Enabled {
		h.d.Log.Info("storage switched on")
		if h.onEnable != nil {
			h.onEnable()
		}
	} else {
		h.clearOutages() // without saved data, requests must reach Tibber at once
		h.d.Log.Info("storage switched off")
	}
	c.JSON(http.StatusOK, h.storageStatus())
}

func (h *handlers) deleteStorageData(c *gin.Context) {
	if !h.checkOrigin(c) || !h.checkPassword(c) {
		return
	}
	if h.d.Store == nil {
		c.JSON(http.StatusServiceUnavailable, apiError{Error: "storage_unavailable"})
		return
	}
	n, err := h.d.Store.DeleteMonths()
	if err != nil {
		h.d.Log.Errorf("cannot delete saved months (%d removed): %v", n, err)
		c.JSON(http.StatusInternalServerError, apiError{Error: "storage_write_failed"})
		return
	}
	h.d.Log.Infof("deleted %d saved months", n)
	c.JSON(http.StatusOK, h.storageStatus())
}
