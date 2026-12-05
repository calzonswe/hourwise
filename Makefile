VERSION ?= $(shell git describe --always --dirty)

.PHONY: test up down logs restart
test:
	yarn test
	yarn test:utc
	$(MAKE) -C server vet test

up:
	VERSION=$(VERSION) docker compose up -d --build

down:
	docker compose down

logs:
	docker compose logs -f --tail=200

restart:
	docker compose restart
