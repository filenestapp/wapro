#!/bin/bash

################################################################################
# Deploy Wapro App (Next.js Static Export)
# Deploys the static HTML to remote host /www/wwwroot/chat.wapro.ai
################################################################################

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$(dirname "$SCRIPT_DIR")")"
WAPRO_APP_DIR="$ROOT_DIR/wapro-app"

source "$SCRIPT_DIR/deploy-lib.sh"

# Default values
SSH_PORT=22
REMOTE_DIR="/www/wwwroot/chat.wapro.ai"
REMOTE_HOST=""
ENVIRONMENT=""
DO_BUILD=false
DRY_RUN=false

show_help() {
    cat << 'EOF'
Deploy Wapro App (Static HTML)

Usage:
  ./deploy-wapro-app.sh [options]

Options:
  -h, --host HOST     Remote host (e.g., user@your-server-ip)
  -p, --port PORT     SSH port (default: 22)
  -d, --dir DIR       Remote directory (default: /www/wwwroot/chat.wapro.ai)
  -e, --env ENV       Environment: prod|staging|dev
  -b, --build         Build before deployment
  -r, --restart       Accepted for deploy.sh compatibility (no-op for static export)
  --dry-run           Show what would be deployed
  --help              Show help message

Examples:
  ./deploy-wapro-app.sh -e prod -b
  ./deploy-wapro-app.sh -h user@your-server-ip -b
EOF
}

while [[ $# -gt 0 ]]; do
    case $1 in
        -h|--host) REMOTE_HOST="$2"; shift 2 ;;
        -p|--port) SSH_PORT="$2"; shift 2 ;;
        -d|--dir)  REMOTE_DIR="$2"; shift 2 ;;
        -e|--env)  ENVIRONMENT="$2"; shift 2 ;;
        -b|--build) DO_BUILD=true; shift ;;
        -r|--restart) shift ;; # No-op for static export; kept for deploy.sh all compatibility
        --dry-run)  DRY_RUN=true; shift ;;
        --help)     show_help; exit 0 ;;
        *)          print_error "Unknown option: $1"; show_help; exit 1 ;;
    esac
done

# Load environment config
if [ -n "$ENVIRONMENT" ]; then
    CONFIG_FILE="$ROOT_DIR/deployment/config/deploy.config"
    if load_env_config "$CONFIG_FILE" "$ENVIRONMENT"; then
        REMOTE_HOST="${DEPLOY_HOST}"
        REMOTE_DIR="${DEPLOY_WAPRO_APP_ROOT:-/www/wwwroot/chat.wapro.ai}"
        SSH_PORT="${DEPLOY_PORT:-22}"
    fi
fi

if [ -z "$REMOTE_HOST" ]; then
    print_error "Remote host is required. Use -h or -e option."
    exit 1
fi

print_header "Wapro App Deployment"
echo "  Environment:  ${ENVIRONMENT:-manual}"
echo "  Remote Host:  $REMOTE_HOST"
echo "  Remote Dir:   $REMOTE_DIR"
echo "  Build First:  $DO_BUILD"
echo ""

# Build
if [ "$DO_BUILD" = true ]; then
    print_info "Building static export..."
    cd "$WAPRO_APP_DIR"

    if [ ! -d "node_modules" ]; then
        print_info "Installing dependencies..."
        npm install
    fi

    NODE_OPTIONS='--max-old-space-size=4096' npm run build

    if [ ! -d "out" ]; then
        print_error "Build failed - out/ directory not found"
        exit 1
    fi

    print_success "Static export: $(du -sh out/ | cut -f1)"
fi

if [ ! -d "$WAPRO_APP_DIR/out" ]; then
    print_error "No out/ directory found. Run with -b to build first."
    exit 1
fi

if [ "$DRY_RUN" = true ]; then
    print_warning "DRY RUN - no changes will be made"
    echo "  Would deploy: $WAPRO_APP_DIR/out/ → $REMOTE_HOST:$REMOTE_DIR/"
    du -sh "$WAPRO_APP_DIR/out/"
    exit 0
fi

# Deploy
test_ssh_connection "$REMOTE_HOST" "$SSH_PORT"

print_info "Creating remote directory..."
ssh -p "$SSH_PORT" "$REMOTE_HOST" "mkdir -p $REMOTE_DIR"

print_info "Deploying static files..."
rsync -avz --delete \
    -e "ssh -p $SSH_PORT" \
    --exclude '.DS_Store' \
    "$WAPRO_APP_DIR/out/" \
    "$REMOTE_HOST:$REMOTE_DIR/"

print_success "Files deployed"

# Nginx note for dynamic routes
print_info "Ensure nginx config has:"
echo "  location /chats/ {"
echo "      try_files \$uri \$uri/ /chats/_chat_.html;"
echo "  }"

print_header "Deployment Complete"
echo "  URL: http://$REMOTE_HOST (via nginx)"
echo "  Dir: $REMOTE_DIR"
echo ""
print_success "Done!"
