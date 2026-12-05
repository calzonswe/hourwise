GO_IMAGE ?= golang:1.25-alpine
DOCKER_GO = docker run --rm \
	-u $(shell id -u):$(shell id -g) \
	-e HOME=/tmp -e GOCACHE=/src/.gocache/build -e GOMODCACHE=/src/.gocache/mod \
	-v $(CURDIR):/src -w /src $(GO_IMAGE)

.PHONY: test vet tidy build fmt
test:
	$(DOCKER_GO) go test ./...
vet:
	$(DOCKER_GO) go vet ./...
tidy:
	$(DOCKER_GO) go mod tidy
build:
	$(DOCKER_GO) go build -o bin/hourwise .
fmt:
	$(DOCKER_GO) gofmt -l main.go internal cmd
