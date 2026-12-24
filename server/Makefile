# Go parameters
BINARY_NAME=wa-plus-server
BUILD_DIR=build
PID_FILE=$(BUILD_DIR)/$(BINARY_NAME).pid
LOG_FILE=$(BUILD_DIR)/$(BINARY_NAME).log
VERSION=$(shell git describe --tags --always --dirty 2>/dev/null || echo "dev")
LDFLAGS=-ldflags "-X main.Version=$(VERSION) -s -w"

# run, restart and dev read this file, when it exists, before .env. Its values win over those in .env.
LOCAL_ENV_FILE=.env.local

# True if the PID file names a running server. The number alone may belong to another program by now.
SERVER_RUNNING=ps -p "$$(cat $(PID_FILE) 2>/dev/null)" -o comm= 2>/dev/null | grep -qF "$(BINARY_NAME)"

.PHONY: run dev build build-linux build-linux-arm64 build-all clean stop restart status log sync-permissions sql-migrate deploy deploy-prod deploy-staging deploy-dev deploy-helper

# Run the built binary in background
run: build
	@if $(SERVER_RUNNING); then \
		echo "Server already running (PID $$(cat $(PID_FILE))). Use 'make restart' to restart."; \
		exit 1; \
	fi
	@echo "Starting server in background..."
	@LOCAL_ENV_FILE=$(LOCAL_ENV_FILE) nohup $(BUILD_DIR)/$(BINARY_NAME) > $(LOG_FILE) 2>&1 & echo $$! > $(PID_FILE)
	@sleep 0.5
	@if $(SERVER_RUNNING); then \
		echo "Server started (PID $$(cat $(PID_FILE)), log: $(LOG_FILE))"; \
	else \
		echo "Server failed to start. Check $(LOG_FILE)"; \
		rm -f $(PID_FILE); \
		exit 1; \
	fi

# Run with go run (foreground, for development)
dev:
	@echo "Starting server in dev mode..."
	@LOCAL_ENV_FILE=$(LOCAL_ENV_FILE) go run main.go

# Build the application for the current OS
build:
	@echo "Building for current OS..."
	@mkdir -p $(BUILD_DIR)
	@go build $(LDFLAGS) -o $(BUILD_DIR)/$(BINARY_NAME) main.go
	@echo "Built: $(BUILD_DIR)/$(BINARY_NAME)"

# Build the application for Linux AMD64
build-linux:
	@echo "Building for Linux (amd64)..."
	@mkdir -p $(BUILD_DIR)
	@GOOS=linux GOARCH=amd64 go build $(LDFLAGS) -o $(BUILD_DIR)/$(BINARY_NAME)-linux-amd64 main.go
	@echo "Built: $(BUILD_DIR)/$(BINARY_NAME)-linux-amd64"

# Build the application for Linux ARM64
build-linux-arm64:
	@echo "Building for Linux (arm64)..."
	@mkdir -p $(BUILD_DIR)
	@GOOS=linux GOARCH=arm64 go build $(LDFLAGS) -o $(BUILD_DIR)/$(BINARY_NAME)-linux-arm64 main.go
	@echo "Built: $(BUILD_DIR)/$(BINARY_NAME)-linux-arm64"

# Build for all Linux platforms
build-all: build build-linux migrate-linux
	@echo "All builds completed in $(BUILD_DIR)/"

# Database tool (cmd/migrate). It does not change the schema
migrate-linux:
	@echo "Building for Linux (amd64)..."
	@mkdir -p $(BUILD_DIR)
	@GOOS=linux GOARCH=amd64 go build $(LDFLAGS) -o $(BUILD_DIR)/$(BINARY_NAME)-migrate-linux-amd64 cmd/migrate/main.go
	@echo "Built: $(BUILD_DIR)/$(BINARY_NAME)-migrate-linux-amd64"


# Clean build artifacts
clean: stop
	@echo "Cleaning build directory..."
	@rm -rf $(BUILD_DIR)
	@echo "Clean complete"

# Stop the server that this directory started. Its normal shutdown takes up to 30 seconds (main.go)
stop:
	@if [ -f $(PID_FILE) ]; then \
		PID=$$(cat $(PID_FILE)) && \
		if $(SERVER_RUNNING); then \
			echo "Stopping server (PID $$PID)..."; \
			kill $$PID; \
			tries=0; \
			while $(SERVER_RUNNING) && [ $$tries -lt 175 ]; do \
				sleep 0.2; \
				tries=$$((tries + 1)); \
			done; \
			if $(SERVER_RUNNING); then \
				echo "Still running after 35 seconds. Force killing..."; \
				kill -9 $$PID 2>/dev/null; \
			fi; \
			echo "Server stopped."; \
		else \
			echo "Server not running, cleaning stale PID file."; \
		fi; \
		rm -f $(PID_FILE); \
	else \
		echo "No server started from this directory (no $(PID_FILE))."; \
	fi

# Restart: build first, so that a failed build leaves the running server alone
restart: build stop run

# Show server status
status:
	@if $(SERVER_RUNNING); then \
		echo "Server running (PID $$(cat $(PID_FILE)))"; \
	else \
		echo "Server not running"; \
	fi

# Tail server log
log:
	@tail -f $(LOG_FILE)

# Sync admin permissions from routes_admin.go to database
sync-permissions:
	@echo "Syncing admin permissions from routes..."
	@go run cmd/sync-permissions/main.go

sql-migrate:
	@./scripts/run-migrations.sh --env-file .env

# Deploy commands
deploy:
	@./deploy.sh

deploy-prod:
	@./scripts/deploy-helper.sh prod

deploy-staging:
	@./scripts/deploy-helper.sh staging

deploy-dev:
	@./scripts/deploy-helper.sh dev

deploy-helper:
	@./scripts/deploy-helper.sh
