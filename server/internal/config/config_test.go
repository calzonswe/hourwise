package config

import (
	"testing"

	"github.com/sirupsen/logrus"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestDefaults(t *testing.T) {
	c, err := Load(env(map[string]string{}))
	if err != nil {
		t.Fatal(err)
	}
	if c.Port != "8080" || c.LogLevel != logrus.InfoLevel || c.TibberToken != "" {
		t.Fatalf("unexpected defaults: %+v", c)
	}
	if c.TibberEndpoint != "https://api.tibber.com/v1-beta/gql" || c.EsettEndpoint != "https://api.opendata.esett.com" {
		t.Fatalf("unexpected endpoints: %+v", c)
	}
}

func TestReadsAndTrimsValues(t *testing.T) {
	c, err := Load(env(map[string]string{"TIBBER_TOKEN": "  abc \n", "PORT": "9000", "LOG_LEVEL": "debug"}))
	if err != nil {
		t.Fatal(err)
	}
	if c.TibberToken != "abc" || c.Port != "9000" || c.LogLevel != logrus.DebugLevel {
		t.Fatalf("unexpected config: %+v", c)
	}
}

func TestRejectsBadLogLevel(t *testing.T) {
	if _, err := Load(env(map[string]string{"LOG_LEVEL": "loud"})); err == nil {
		t.Fatal("expected an error for LOG_LEVEL=loud")
	}
}

func TestRejectsBadPort(t *testing.T) {
	if _, err := Load(env(map[string]string{"PORT": "eighty"})); err == nil {
		t.Fatal("expected an error for PORT=eighty")
	}
}
