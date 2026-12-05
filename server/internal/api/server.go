package api

import (
	"net/http"

	"github.com/calzonswe/off-peak/server/internal/storage"
)

// Server owns the handlers, so the HTTP router and the background collector
// share one cache, one fetch-once guard and one view of the settings.
type Server struct {
	h *handlers
}

// New builds a Server. Storage settings are read once here; if they cannot
// be read, storage stays off.
func New(d Deps) *Server {
	h := &handlers{d: d, wake: make(chan struct{}, 1), sleep: realSleep}
	if d.Store != nil {
		st, err := d.Store.Settings()
		if err != nil {
			d.Log.Errorf("cannot read storage settings, storage stays off: %v", err)
		}
		h.st = st
	}
	s := &Server{h: h}
	h.onEnable = s.Wake
	return s
}

// Handler returns the HTTP router.
func (s *Server) Handler() http.Handler { return newRouter(s.h) }

func (h *handlers) settings() storage.Settings {
	h.stMu.Lock()
	defer h.stMu.Unlock()
	return h.st
}

func (h *handlers) storageOn() bool { return h.d.Store != nil && h.settings().Enabled }
