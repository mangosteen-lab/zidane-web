SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

.PHONY: help install start dev preview test typecheck build audit check clean

help:
	@echo "Zidane Web"
	@echo "  make install    Install dependencies from package-lock.json"
	@echo "  make start      Build and start the standalone preview server"
	@echo "  make dev        Start the development server with file logging"
	@echo "  make test       Run browser-client tests"
	@echo "  make typecheck  Check TypeScript"
	@echo "  make build      Create the production bundle"
	@echo "  make audit      Check dependencies for high-severity issues"
	@echo "  make check      Run tests, typecheck, build, and audit"
	@echo "  make clean      Remove generated local artifacts"

install:
	npm ci

# Vite preview provides a foreground host process with the same API/WebSocket proxy as
# development. The nginx container remains the production deployment path.
start: build
	node scripts/with-logfile.mjs ./node_modules/.bin/vite preview

dev:
	node scripts/with-logfile.mjs ./node_modules/.bin/vite

preview: start

test:
	npm test

typecheck:
	npm run typecheck

build:
	npm run build

audit:
	npm audit --audit-level=high

check: test typecheck build audit

clean:
	rm -rf dist node_modules .vite logs tsconfig.tsbuildinfo
