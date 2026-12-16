.PHONY: build web check test run bench crash e2e

VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)

build: web
	go build -ldflags "-X main.version=$(VERSION)" -o bin/vigil ./cmd/vigil

web:
	cd web && pnpm install --frozen-lockfile && pnpm build

test:
	go test -race ./...

check:
	test -z "$$(gofmt -l cmd internal e2e web/embed.go)"
	go vet ./...
	go test -race ./...
	cd web && pnpm lint && pnpm typecheck && pnpm test

run: build
	./bin/vigil serve

# Large-history benchmark (1 million synthetic messages; several minutes). Results: docs/performance.md
bench:
	go test -tags bench -count=1 -timeout 60m -run TestLargeHistory -v ./internal/bench

# Stop the daemon abruptly 50 times during ingest, then compare with a clean run.
crash:
	e2e/crash/run.sh

# Whole-system checks: loopback-only sockets, then the browser and accessibility suite.
e2e:
	go test -tags e2e -count=1 -timeout 10m ./e2e
	cd web && pnpm e2e
