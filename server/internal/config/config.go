// Package config reads Hourwise's settings from environment variables.
package config

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/sirupsen/logrus"
)

const (
	defaultTibberEndpoint = "https://api.tibber.com/v1-beta/gql"
	defaultEsettEndpoint  = "https://api.opendata.esett.com"
)

// Config holds all runtime settings. TibberToken may be empty: the server
// still starts so the setup screen and health check work.
type Config struct {
	TibberToken      string
	Port             string
	LogLevel         logrus.Level
	TibberEndpoint   string
	EsettEndpoint    string
	SettingsPassword string
	DataDir          string
}

// Load reads the configuration using getenv (normally os.Getenv).
func Load(getenv func(string) string) (Config, error) {
	get := func(key, def string) string {
		if v := strings.TrimSpace(getenv(key)); v != "" {
			return v
		}
		return def
	}

	c := Config{
		TibberToken:      strings.TrimSpace(getenv("TIBBER_TOKEN")),
		Port:             get("PORT", "8080"),
		TibberEndpoint:   get("TIBBER_ENDPOINT", defaultTibberEndpoint),
		EsettEndpoint:    get("ESETT_ENDPOINT", defaultEsettEndpoint),
		SettingsPassword: strings.TrimSpace(getenv("SETTINGS_PASSWORD")),
		DataDir:          get("DATA_DIR", "/data"),
	}

	if p, err := strconv.Atoi(c.Port); err != nil || p < 1 || p > 65535 {
		return Config{}, fmt.Errorf("PORT must be a number between 1 and 65535, got %q", c.Port)
	}

	level, err := logrus.ParseLevel(get("LOG_LEVEL", "info"))
	if err != nil {
		return Config{}, fmt.Errorf("LOG_LEVEL must be debug, info, warn or error: %w", err)
	}
	c.LogLevel = level
	return c, nil
}
