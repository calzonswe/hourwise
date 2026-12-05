// Command off-peak serves the Off-peak web app and its API.
package main

import (
	"context"
	"errors"
	"flag"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/calzonswe/off-peak/server/internal/api"
	"github.com/calzonswe/off-peak/server/internal/cache"
	"github.com/calzonswe/off-peak/server/internal/config"
	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/storage"
	"github.com/calzonswe/off-peak/server/internal/tibber"
	"github.com/sirupsen/logrus"
)

// resolution: Tibber consumption is hourly only (R1, decisions.md 2026-12-05).
const resolution = tibber.Hourly

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	static := flag.String("static", "", "folder containing the built web page")
	flag.Parse()

	log := logrus.New()
	log.SetOutput(os.Stdout)
	log.SetFormatter(&logrus.TextFormatter{FullTimestamp: true})

	cfg, err := config.Load(os.Getenv)
	if err != nil {
		log.WithError(err).Fatal("invalid configuration")
	}
	log.SetLevel(cfg.LogLevel)

	if cfg.TibberToken == "" {
		log.Error(`tibber token not set – see README "Setup"`)
	}

	store, err := storage.Open(cfg.DataDir, log)
	if err != nil {
		log.Errorf("local storage unavailable, the app runs without it: %v", err)
		store = nil
	}

	// One Server serves requests and runs the collector, so switching storage
	// on wakes the collector that is actually running.
	apiSrv := api.New(api.Deps{
		Tibber:          tibber.New(cfg.TibberEndpoint, cfg.TibberToken, log),
		Esett:           esett.New(cfg.EsettEndpoint),
		Cache:           cache.New(200, time.Now),
		Log:             log,
		Now:             time.Now,
		TokenConfigured: cfg.TibberToken != "",
		Resolution:      resolution,
		StaticDir:       *static,
		Version:         version,

		Store:            store,
		SettingsPassword: cfg.SettingsPassword,
	})

	srv := &http.Server{Addr: ":" + cfg.Port, Handler: apiSrv.Handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	collectorDone := make(chan struct{})
	go func() {
		apiSrv.RunCollector(ctx)
		close(collectorDone)
	}()

	go func() {
		log.Infof("off-peak started, version %s, listening on :%s", version, cfg.Port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.WithError(err).Fatal("server stopped unexpectedly")
		}
	}()

	<-ctx.Done()
	log.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second) // compose stop_grace_period is 15 s
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.WithError(err).Error("shutdown did not finish cleanly")
	}
	select {
	case <-collectorDone:
	case <-shutdownCtx.Done():
		log.Error("background download did not stop in time")
	}
}
