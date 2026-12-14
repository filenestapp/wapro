# WA Plus Extension - Makefile
# Convenient commands for development, building, and packaging

.PHONY: help dev build install clean package package-standalone package-crx package-node test lint

# Default target
.DEFAULT_GOAL := help

# Colors for terminal output
BLUE := \033[0;34m
GREEN := \033[0;32m
YELLOW := \033[0;33m
CYAN := \033[0;36m
NC := \033[0m # No Color

help: ## Show this help message
	@echo '$(CYAN)WA Plus Extension - Development Commands$(NC)'
	@echo ''
	@echo 'Usage: make [target]'
	@echo ''
	@echo '$(GREEN)Development:$(NC)'
	@awk 'BEGIN {FS = ":.*##"} /^[a-zA-Z_-]+:.*?##/ {printf "  $(CYAN)%-15s$(NC) %s\n", $$1, $$2}' $(MAKEFILE_LIST) | grep -E 'Development|Install|Clean|Build|Package|Test|Other' || true
	@echo ''

## Development Commands

dev: ## Start development server with hot reload
	@echo '$(BLUE)Starting development server...$(NC)'
	npm run dev

install: ## Install dependencies
	@echo '$(BLUE)Installing dependencies...$(NC)'
	npm install

## Installation Commands

install-extension: ## Install extension locally (development mode)
	@echo '$(BLUE)Installing extension locally...$(NC)'
	npm run install:extension

## Cleaning Commands

clean: ## Clean build artifacts
	@echo '$(BLUE)Cleaning build artifacts...$(NC)'
	npm run clean
	@echo '$(GREEN)✓ Clean complete$(NC)'

clean-all: clean ## Clean everything including dependencies and generated files
	@echo '$(BLUE)Deep cleaning...$(NC)'
	rm -rf node_modules
	rm -f *.zip *.crx
	rm -f extension-key.pem
	rm -rf dist-package*
	@echo '$(GREEN)✓ Deep clean complete$(NC)'

## Building Commands

build: ## Build extension for development
	@echo '$(BLUE)Building extension (development)...$(NC)'
	npm run build

build-prod: ## Build extension for production
	@echo '$(BLUE)Building extension (production)...$(NC)'
	npm run build:prod

## Packaging Commands

package: package-standalone ## Create standalone package (default, no Node.js required)

package-standalone: ## Create standalone package (no Node.js required on user machine)
	@echo '$(BLUE)Creating standalone package...$(NC)'
	@echo '$(YELLOW)⚠ Users do NOT need Node.js to install this package$(NC)'
	npm run package:standalone
	@echo '$(GREEN)✓ Package created: wa-plus-extension-standalone.zip$(NC)'
	@echo '$(CYAN)ℹ Users can install by running install.bat (Windows) or install.sh (Mac/Linux)$(NC)'

package-node: ## Create package with Node.js installer (users need Node.js)
	@echo '$(BLUE)Creating Node.js package...$(NC)'
	@echo '$(YELLOW)⚠ Users need Node.js 16+ to install this package$(NC)'
	npm run package:dist
	@echo '$(GREEN)✓ Package created: wa-plus-extension-package.zip$(NC)'
	@echo '$(CYAN)ℹ Users need to run: node install.js$(NC)'

package-crx: ## Create signed CRX package (drag-and-drop installation)
	@echo '$(BLUE)Creating CRX package...$(NC)'
	@echo '$(YELLOW)⚠ This requires a signing key (extension-key.pem)$(NC)'
	@echo '$(YELLOW)⚠ A new key will be generated on first run$(NC)'
	npm run package:crx
	@echo '$(GREEN)✓ CRX package created: wa-plus-extension.crx$(NC)'
	@echo '$(CYAN)ℹ Users can drag and drop the CRX file into Chrome$(NC)'
	@echo ''
	@echo '$(YELLOW)⚠ IMPORTANT: Keep extension-key.pem safe and backed up!$(NC)'
	@echo '$(YELLOW)⚠ This key determines the extension ID$(NC)'

package-all: clean package-standalone package-node package-crx ## Create all package types
	@echo '$(GREEN)✓ All packages created$(NC)'
	@ls -lh *.zip *.crx 2>/dev/null || true

## Distribution Commands

dist: clean build-prod package-standalone ## Create distribution package (production build + standalone package)
	@echo '$(GREEN)✓ Distribution ready: wa-plus-extension-standalone.zip$(NC)'

dist-crx: clean build-prod package-crx ## Create CRX distribution (production build + CRX)
	@echo '$(GREEN)✓ CRX distribution ready: wa-plus-extension.crx$(NC)'

## Testing Commands

test: ## Run tests
	@echo '$(BLUE)Running tests...$(NC)'
	npm test

test-watch: ## Run tests in watch mode
	@echo '$(BLUE)Running tests in watch mode...$(NC)'
	npm run test:watch

test-coverage: ## Run tests with coverage report
	@echo '$(BLUE)Running tests with coverage...$(NC)'
	npm run test:coverage

## Linting Commands

lint: ## Run linter
	@echo '$(BLUE)Running linter...$(NC)'
	npm run lint

lint-fix: ## Fix linting issues automatically
	@echo '$(BLUE)Fixing linting issues...$(NC)'
	npm run lint:fix

format: ## Format code
	@echo '$(BLUE)Formatting code...$(NC)'
	npm run format

format-check: ## Check code formatting
	@echo '$(BLUE)Checking code formatting...$(NC)'
	npm run format:check

## Version Commands

version-patch: ## Increment patch version (1.0.0 → 1.0.1)
	npm version patch

version-minor: ## Increment minor version (1.0.0 → 1.1.0)
	npm version minor

version-major: ## Increment major version (1.0.0 → 2.0.0)
	npm version major

## Git Commands

git-status: ## Show git status
	git status

git-push: ## Push commits to remote
	git push

git-pull: ## Pull changes from remote
	git pull

## Utility Commands

info: ## Show project information
	@echo '$(CYAN)WA Plus Extension$(NC)'
	@echo ''
	@echo '$(GREEN)Package Information:$(NC)'
	@echo '  Name: $$(node -p "require('./package.json').name")'
	@echo '  Version: $$(node -p "require('./package.json').version")'
	@echo '  Description: $$(node -p "require('./package.json').description")'
	@echo ''
	@echo '$(GREEN)Available Scripts:$(NC)'
	@npm run | grep -v 'Lifecycle scripts included via'

check-deps: ## Check for outdated dependencies
	@echo '$(BLUE)Checking for outdated dependencies...$(NC)'
	npm outdated

update-deps: ## Update dependencies to latest versions
	@echo '$(BLUE)Updating dependencies...$(NC)'
	npm update

## Quick Start Commands

quick-start: install build ## Quick start: install deps and build
	@echo '$(GREEN)✓ Quick start complete!$(NC)'
	@echo '$(CYAN)Run "make install-extension" to install the extension locally$(NC)'

quick-dist: install dist-crx ## Quick distribution: install deps and create CRX
	@echo '$(GREEN)✓ Distribution ready!$(NC)'
	@echo '$(CYAN)Distribute wa-plus-extension.crx to users$(NC)'

## Documentation Commands

docs: ## Show documentation links
	@echo '$(CYAN)Documentation:$(NC)'
	@echo '  CRX Installation: CRX-INSTALLATION.md'
	@echo '  General Installation: INSTALLATION.md'
	@echo ''
	@echo '$(CYAN)Quick Reference:$(NC)'
	@echo '  make package-standalone  - No Node.js required (recommended)'
	@echo '  make package-crx         - Drag-and-drop CRX file'
	@echo '  make package-node        - Node.js installer'

## Development Workflow Commands

workflow-dev: dev ## Development workflow: start dev server
	@echo '$(GREEN)✓ Development server started$(NC)'

workflow-build: clean build-prod ## Build workflow: clean and build for production
	@echo '$(GREEN)✓ Production build complete$(NC)'

workflow-release: clean build-prod package-all ## Release workflow: build and create all packages
	@echo '$(GREEN)✓ Release ready!$(NC)'
	@echo '$(CYAN)Don'\''t forget to:'$(NC)'
	@echo '  1. Test the packages'
	@echo '  2. Commit changes with version bump'
	@echo '  3. Create git tag'
	@echo '  4. Push to remote'

## Security Commands

security-check: ## Check for security vulnerabilities in dependencies
	@echo '$(BLUE)Checking for security vulnerabilities...$(NC)'
	npm audit

security-fix: ## Fix security vulnerabilities automatically
	@echo '$(BLUE)Fixing security vulnerabilities...$(NC)'
	npm audit fix

## Backup Commands

backup-key: ## Backup extension signing key
	@if [ -f extension-key.pem ]; then \
		echo '$(BLUE)Backing up extension key...$(NC)'; \
		cp extension-key.pem extension-key.pem.backup-$$(date +%Y%m%d); \
		echo '$(GREEN)✓ Key backed up to: extension-key.pem.backup-$$(date +%Y%m%d)$(NC)'; \
	else \
		echo '$(YELLOW)⚠ No extension key found. Run "make package-crx" to generate one.$(NC)'; \
	fi

## Quick Help Aliases

h: help ## Alias for help
all: package-all ## Alias for package-all
crx: package-crx ## Alias for package-crx
standalone: package-standalone ## Alias for package-standalone
node: package-node ## Alias for package-node

## Environment Commands

dev-setup: ## Set up development environment
	@echo '$(BLUE)Setting up development environment...$(NC)'
	@echo '$(CYAN)Installing dependencies...$(NC)'
	npm install
	@echo '$(CYAN)Building extension...$(NC)'
	npm run build
	@echo '$(GREEN)✓ Development environment ready!$(NC)'
	@echo '$(CYAN)Run "make install-extension" to install the extension$(NC)'

prod-build: clean build-prod ## Clean and build for production
	@echo '$(GREEN)✓ Production build complete$(NC)'
	@echo '$(CYAN)Run "make package" to create distribution packages$(NC)'
