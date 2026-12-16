#!/bin/bash

################################################################################
# Deploy Server (Backend)
# Deploys the Go backend server to remote host
################################################################################

set -e

# Get script directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$(dirname "$SCRIPT_DIR")")"
SERVER_DIR="$ROOT_DIR/server"

# Load deployment library
source "$SCRIPT_DIR/deploy-lib.sh"

# Default values
SSH_PORT=22
SOURCE_DIR="$SERVER_DIR/build"
BUILD_TARGET="linux"
SERVICE_NAME="wa-plus-server"
DO_BUILD=false
DO_RESTART=false
DRY_RUN=false
DEPLOY_ENV_FILE=false
REMOTE_HOST=""
REMOTE_DIR=""
ENVIRONMENT=""

# Show help
show_help() {
    cat << 'EOF'
Deploy Server (Backend)

Usage:
  ./deploy-server.sh [options]

Options:
  -h, --host HOST          Remote host (e.g., user@server.com)
  -p, --port PORT          SSH port (default: 22)
  -d, --dir DIR           Remote deployment directory
  -e, --env ENV           Environment: prod|staging|dev
  -b, --build             Build before deployment
  -t, --target TARGET     Build target: linux|linux-arm64|migrate (default: linux)
  -r, --restart           Restart service after deployment
  --service NAME          Service name (default: wa-plus-server)
  --deploy-env            Replace the remote .env with server/.env
  --dry-run               Show what would be deployed without deploying
  --help                  Show this help message

Examples:
  # Deploy to production using config
  ./deploy-server.sh -e prod -b -r

  # Deploy with specific host
  ./deploy-server.sh -h user@server.com -d /opt/wa-plus -b -r

  # Deploy specific build target
  ./deploy-server.sh -e prod -b -t linux-arm64 -r

  # Dry run
  ./deploy-server.sh -e prod -b --dry-run
EOF
}

# Parse arguments
while [[ $# -gt 0 ]]; do
    case $1 in
        -h|--host)
            REMOTE_HOST="$2"
            shift 2
            ;;
        -p|--port)
            SSH_PORT="$2"
            shift 2
            ;;
        -d|--dir)
            REMOTE_DIR="$2"
            shift 2
            ;;
        -e|--env)
            ENVIRONMENT="$2"
            shift 2
            ;;
        -b|--build)
            DO_BUILD=true
            shift
            ;;
        -t|--target)
            BUILD_TARGET="$2"
            shift 2
            ;;
        -r|--restart)
            DO_RESTART=true
            shift
            ;;
        --service)
            SERVICE_NAME="$2"
            shift 2
            ;;
        --deploy-env)
            DEPLOY_ENV_FILE=true
            shift
            ;;
        --dry-run)
            DRY_RUN=true
            shift
            ;;
        --help)
            show_help
            exit 0
            ;;
        *)
            print_error "Unknown option: $1"
            show_help
            exit 1
            ;;
    esac
done

# Load environment configuration if specified
if [ -n "$ENVIRONMENT" ]; then
    CONFIG_FILE="$ROOT_DIR/deployment/config/deploy.config"
    load_env_config "$CONFIG_FILE" "$ENVIRONMENT"
    REMOTE_HOST="${DEPLOY_HOST}"
    if [ -z "$DEPLOY_DIR" ]; then
        print_error "The server deployment directory is required."
        exit 1
    fi
    REMOTE_DIR="${DEPLOY_DIR}/server"
    SSH_PORT="${DEPLOY_PORT:-22}"
    SERVICE_NAME="$DEPLOY_SERVICE"
fi

# Validate required parameters
if [ -z "$REMOTE_HOST" ]; then
    print_error "Remote host is required. Use -h or -e option."
    exit 1
fi

if [ -z "$REMOTE_DIR" ]; then
    print_error "Remote directory is required. Use -d or -e option."
    exit 1
fi

if [ "${IS_STAGING:-false}" = true ]; then
    if [[ ! "$SERVICE_NAME" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_@.-]*$ || "${SERVICE_NAME%.service}" = "${PROD_SERVICE%.service}" ]]; then
        print_error "Set STAGING_SERVICE to a dedicated staging service."
        exit 1
    fi
    validate_staging_paths "$DEPLOY_DIR" "$REMOTE_DIR/build" "$REMOTE_DIR/backups"
fi

HEALTH_PORT="${HEALTH_PORT:-8080}"
if [[ ! "$HEALTH_PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( HEALTH_PORT > 65535 )); then
    print_error "Invalid health check port."
    exit 1
fi
HEALTH_URL="http://localhost:$HEALTH_PORT/health"

# Show deployment configuration
print_header "Server Deployment Configuration"
echo "  Environment:       ${ENVIRONMENT:-manual}"
echo "  Remote Host:       $REMOTE_HOST"
echo "  SSH Port:          $SSH_PORT"
echo "  Remote Directory:  $REMOTE_DIR"
echo "  Source Directory:  $SOURCE_DIR"
echo "  Build Target:      $BUILD_TARGET"
echo "  Build Before:      $DO_BUILD"
echo "  Restart Service:   $DO_RESTART"
echo "  Service Name:      $SERVICE_NAME"
echo "  Deploy Env File:   $DEPLOY_ENV_FILE"
echo "  Dry Run:           $DRY_RUN"
echo ""

# Confirm deployment for production
if [ -n "$ENVIRONMENT" ]; then
    confirm_deployment "$ENVIRONMENT" || exit 0
fi

# Build if requested
if [ "$DO_BUILD" = true ]; then
    print_info "Building server application..."
    cd "$SERVER_DIR"

    case $BUILD_TARGET in
        linux)
            make build-linux
            BINARY_NAME="wa-plus-server-linux-amd64"
            ;;
        linux-arm64)
            make build-linux-arm64
            BINARY_NAME="wa-plus-server-linux-arm64"
            ;;
        migrate)
            make migrate-linux
            BINARY_NAME="wa-plus-server-migrate-linux-amd64"
            ;;
        *)
            print_error "Unknown build target: $BUILD_TARGET"
            exit 1
            ;;
    esac

    print_success "Build completed: build/$BINARY_NAME"
fi

# Check if source directory exists
if [ ! -d "$SOURCE_DIR" ]; then
    print_error "Source directory not found: $SOURCE_DIR"
    print_info "Try running with --build option"
    exit 1
fi

if [ -z "$BINARY_NAME" ]; then
    case $BUILD_TARGET in
        linux)
            BINARY_NAME="wa-plus-server-linux-amd64"
            ;;
        linux-arm64)
            BINARY_NAME="wa-plus-server-linux-arm64"
            ;;
        migrate)
            BINARY_NAME="wa-plus-server-migrate-linux-amd64"
            ;;
    esac
fi

SOURCE_BINARY="$SOURCE_DIR/$BINARY_NAME"
if [ ! -f "$SOURCE_BINARY" ]; then
    print_error "Build output not found: $SOURCE_BINARY"
    print_info "Try running with --build option"
    exit 1
fi

# Dry run mode
if [ "$DRY_RUN" = true ]; then
    print_warning "DRY RUN MODE - No actual changes will be made"
    echo ""
    print_info "Would execute the following actions:"
    echo "  1. Create remote directory: $REMOTE_DIR"
    echo "  2. Create backup directory: $REMOTE_DIR/backups"
    echo "  3. Backup the existing $BINARY_NAME binary (if any)"
    echo "  4. Upload $SOURCE_BINARY atomically"
    if [ "$DO_RESTART" = true ]; then
        echo "  5. Restart service: $SERVICE_NAME"
    fi
    if [ "$BUILD_TARGET" != migrate ]; then
        echo "  Verify $HEALTH_URL on the remote host"
    fi
    echo ""
    print_info "Files to be deployed:"
    ls -lh "$SOURCE_BINARY"
    exit 0
fi

# Test SSH connection
test_ssh_connection "$REMOTE_HOST" "$SSH_PORT"

# Create remote directories
create_remote_dir "$REMOTE_HOST" "$SSH_PORT" "$REMOTE_DIR/build"
create_remote_dir "$REMOTE_HOST" "$SSH_PORT" "$REMOTE_DIR/backups"

# Backup the active binary without copying logs, PID files, or environment data.
backup_deployment "$REMOTE_HOST" "$SSH_PORT" "$REMOTE_DIR" "build/$BINARY_NAME"

# Upload to a temporary path and atomically replace the active binary.
REMOTE_TEMP_BINARY="$REMOTE_DIR/build/.${BINARY_NAME}.upload"
print_info "Uploading binary: $BINARY_NAME"
scp -P "$SSH_PORT" "$SOURCE_BINARY" "$REMOTE_HOST:$REMOTE_TEMP_BINARY"
ssh -p "$SSH_PORT" "$REMOTE_HOST" \
    "chmod 755 '$REMOTE_TEMP_BINARY' && chown wapro:wapro '$REMOTE_TEMP_BINARY' && mv '$REMOTE_TEMP_BINARY' '$REMOTE_DIR/build/$BINARY_NAME'"
print_success "Binary deployed successfully"

# Deploy .env only when explicitly requested.
if [ "$DEPLOY_ENV_FILE" = true ]; then
    if [ ! -f "$SERVER_DIR/.env" ]; then
        print_error "Environment file not found: $SERVER_DIR/.env"
        exit 1
    fi
    scp -P "$SSH_PORT" "$SERVER_DIR/.env" "$REMOTE_HOST:$REMOTE_DIR/build/.env"
    ssh -p "$SSH_PORT" "$REMOTE_HOST" \
        "chown wapro:wapro '$REMOTE_DIR/build/.env' && chmod 600 '$REMOTE_DIR/build/.env'"
    print_success ".env file deployed"
fi

# Restart service if requested
if [ "$DO_RESTART" = true ]; then
    restart_service "$REMOTE_HOST" "$SSH_PORT" "$SERVICE_NAME"

    # Show service status
    echo ""
    print_info "Service status:"
    check_service_status "$REMOTE_HOST" "$SSH_PORT" "$SERVICE_NAME" || true
fi

# The migration binary does not serve HTTP.
if [ "$BUILD_TARGET" != migrate ]; then
    if [ "$DO_RESTART" != true ]; then
        print_warning "No restart requested. Checking the running service only."
    fi
    print_info "Checking $HEALTH_URL on the remote host..."
    if ! ssh -p "$SSH_PORT" "$REMOTE_HOST" "sh -s -- '$HEALTH_URL'" <<'HEALTH'
for attempt in 1 2 3 4 5 6; do
    if result=$(curl -q -fsS --noproxy '*' --connect-timeout 2 --max-time 5 -w '\n%{http_code}' "$1") &&
       [ "$(printf '%s\n' "$result" | tail -n 1)" = 200 ] &&
       printf '%s' "$result" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"'; then
        exit 0
    fi
    [ "$attempt" = 6 ] || sleep 2
done
exit 1
HEALTH
    then
        print_error "Server /health verification failed. Backups retained."
        exit 1
    fi
    print_success "Server /health verified"
fi

# Display deployment summary
show_deployment_summary "$REMOTE_HOST" "$SSH_PORT" "$REMOTE_DIR" "$SERVICE_NAME"

print_info "To run the application on the remote server:"
echo "  ssh -p $SSH_PORT $REMOTE_HOST"
echo "  cd $REMOTE_DIR/build"
echo "  ./wa-plus-server-linux-amd64"
echo ""

# Cleanup old backups
cleanup_old_backups "$REMOTE_HOST" "$SSH_PORT" "$REMOTE_DIR/backups" 5

print_success "Server deployment completed!"
