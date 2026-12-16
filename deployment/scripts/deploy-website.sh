#!/bin/bash

################################################################################
# Deploy Website (Next.js)
# Deploys the Next.js website to remote host
################################################################################

set -e

# Get script directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$(dirname "$SCRIPT_DIR")")"
WEBSITE_DIR="$ROOT_DIR/website"

# Load deployment library
source "$SCRIPT_DIR/deploy-lib.sh"

# Default values
SSH_PORT=22
SOURCE_DIR="$WEBSITE_DIR/out"
WEB_ROOT="/www/wwwroot/wapro.ai"
NGINX_CONFIG=""
DO_BUILD=false
DO_RELOAD_NGINX=false
DRY_RUN=false
REMOTE_HOST=""
ENVIRONMENT=""

# Show help
show_help() {
    cat << 'EOF'
Deploy Website (Next.js Static Export)

Usage:
  ./deploy-website.sh [options]

Options:
  -h, --host HOST          Remote host (e.g., user@server.com)
  -p, --port PORT          SSH port (default: 22)
  -d, --dir DIR           Web root directory (default: /www/wwwroot/wapro.ai)
  -e, --env ENV           Environment: prod|staging|dev
  -b, --build             Build before deployment
  -n, --nginx             Reload nginx after deployment
  --nginx-config FILE     Deploy nginx configuration file
  --dry-run               Show what would be deployed without deploying
  --help                  Show this help message

Examples:
  # Deploy to production using config
  ./deploy-website.sh -e prod -b -n

  # Deploy with specific host
  ./deploy-website.sh -h user@server.com -d /www/wwwroot/wapro.ai -b -n

  # Deploy with nginx config
  ./deploy-website.sh -e prod -b --nginx-config nginx.conf -n

  # Dry run
  ./deploy-website.sh -e prod -b --dry-run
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
            WEB_ROOT="$2"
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
        -n|--nginx)
            DO_RELOAD_NGINX=true
            shift
            ;;
        --nginx-config)
            NGINX_CONFIG="$2"
            shift 2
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
    WEB_ROOT="$DEPLOY_WEBSITE_ROOT"
    SSH_PORT="${DEPLOY_PORT:-22}"
fi

# Validate required parameters
if [ -z "$REMOTE_HOST" ]; then
    print_error "Remote host is required. Use -h or -e option."
    exit 1
fi

BACKUP_DIR="$(dirname "$WEB_ROOT")/backups/website"
if [ "${IS_STAGING:-false}" = true ]; then
    BACKUP_DIR="$BACKUP_DIR-staging"
    if [ -n "$NGINX_CONFIG" ]; then
        print_error "Staging cannot replace the production nginx site configuration."
        exit 1
    fi
fi
validate_staging_paths "$WEB_ROOT" "$BACKUP_DIR"

# Show deployment configuration
print_header "Website Deployment Configuration"
echo "  Environment:       ${ENVIRONMENT:-manual}"
echo "  Remote Host:       $REMOTE_HOST"
echo "  SSH Port:          $SSH_PORT"
echo "  Web Root:          $WEB_ROOT"
echo "  Source Directory:  $SOURCE_DIR"
echo "  Build Before:      $DO_BUILD"
echo "  Reload Nginx:      $DO_RELOAD_NGINX"
echo "  Nginx Config:      ${NGINX_CONFIG:-none}"
echo "  Dry Run:           $DRY_RUN"
echo ""

# Confirm deployment for production
if [ -n "$ENVIRONMENT" ]; then
    confirm_deployment "$ENVIRONMENT" || exit 0
fi

# Build if requested
if [ "$DO_BUILD" = true ]; then
    print_info "Building Next.js website..."
    cd "$WEBSITE_DIR"

    # Install dependencies if needed
    if [ ! -d "node_modules" ]; then
        print_info "Installing dependencies..."
        npm install
    fi

    # Determine build command based on environment
    BUILD_CMD="npm run build"
    case "$ENVIRONMENT" in
        prod|production)
            print_info "Building for production environment..."
            ;;
        staging|stage)
            print_info "Building for staging environment..."
            ;;
        dev|development)
            print_info "Building for development environment..."
            ;;
        *)
            print_info "Building with default configuration..."
            ;;
    esac

    # Build the application
    print_info "Running: $BUILD_CMD"
    $BUILD_CMD

    # Verify build output
    if [ ! -d "out" ]; then
        print_error "Build failed - out directory not found"
        exit 1
    fi

    print_success "Build completed: out directory created"
fi

# Check if out directory exists
if [ ! -d "$SOURCE_DIR" ]; then
    print_error "Build output not found: $SOURCE_DIR"
    print_info "Try running with --build option"
    exit 1
fi

# Dry run mode
if [ "$DRY_RUN" = true ]; then
    print_warning "DRY RUN MODE - No actual changes will be made"
    echo ""
    print_info "Would execute the following actions:"
    echo "  1. Create backup directory: $BACKUP_DIR"
    echo "  2. Back up existing files (if any)"
    echo "  3. Create web root directory: $WEB_ROOT"
    echo "  4. Upload static files from out/ directory"
    if [ -n "$NGINX_CONFIG" ]; then
        echo "  5. Deploy nginx configuration"
    fi
    if [ "$DO_RELOAD_NGINX" = true ]; then
        echo "  6. Reload nginx"
    fi
    echo ""
    print_info "Files to be deployed:"
    du -sh "$SOURCE_DIR" 2>/dev/null || true
    echo ""
    exit 0
fi

# Test SSH connection
test_ssh_connection "$REMOTE_HOST" "$SSH_PORT"

# Create remote directories
create_remote_dir "$REMOTE_HOST" "$SSH_PORT" "$BACKUP_DIR"

# Backup existing deployment
backup_deployment "$REMOTE_HOST" "$SSH_PORT" "$(dirname "$WEB_ROOT")" "$(basename "$WEB_ROOT")" "$BACKUP_DIR"
create_remote_dir "$REMOTE_HOST" "$SSH_PORT" "$WEB_ROOT"

# Deploy static files
print_info "Deploying static website files..."

# Deploy out directory contents (static export)
print_info "Uploading out/ directory..."
rsync -avz --delete \
    --exclude='.user.ini' \
    -e "ssh -p $SSH_PORT" \
    "$SOURCE_DIR/" \
    "$REMOTE_HOST:$WEB_ROOT/"

print_success "Static files deployed"

# Set correct permissions
print_info "Setting file permissions..."
ssh -p "$SSH_PORT" "$REMOTE_HOST" \
    "sudo find '$WEB_ROOT' -mindepth 1 ! -name '.user.ini' -exec chown -h wapro:wapro {} +"
ssh -p "$SSH_PORT" "$REMOTE_HOST" \
    "sudo find '$WEB_ROOT' -type d -exec chmod 755 {} +"
ssh -p "$SSH_PORT" "$REMOTE_HOST" \
    "sudo find '$WEB_ROOT' -type f ! -name '.user.ini' -exec chmod 644 {} +"

# Deploy nginx configuration if provided
if [ -n "$NGINX_CONFIG" ] && [ -f "$NGINX_CONFIG" ]; then
    print_info "Deploying nginx configuration..."

    # Backup existing nginx config
    ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo cp /etc/nginx/sites-available/wapro.ai /etc/nginx/sites-available/wapro.ai.backup 2>/dev/null || true"

    # Upload new config
    scp -P "$SSH_PORT" "$NGINX_CONFIG" "$REMOTE_HOST:/tmp/wapro.ai.conf"
    ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo mv /tmp/wapro.ai.conf /etc/nginx/sites-available/wapro.ai"

    # Enable site if not already enabled
    ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo ln -sf /etc/nginx/sites-available/wapro.ai /etc/nginx/sites-enabled/wapro.ai 2>/dev/null || true"

    print_success "Nginx configuration deployed"

    # Test nginx configuration
    print_info "Testing nginx configuration..."
    if ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo nginx -t" 2>&1 | grep -q "successful"; then
        print_success "Nginx configuration is valid"
    else
        print_error "Nginx configuration test failed!"
        print_warning "Restoring backup configuration..."
        ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo cp /etc/nginx/sites-available/wapro.ai.backup /etc/nginx/sites-available/wapro.ai 2>/dev/null || true"
        exit 1
    fi
fi

# Reload nginx if requested
if [ "$DO_RELOAD_NGINX" = true ]; then
    reload_nginx "$REMOTE_HOST" "$SSH_PORT"
fi

# Display deployment summary
print_header "Deployment Summary"
echo "Remote Host:     $REMOTE_HOST:$SSH_PORT"
echo "Web Root:        $WEB_ROOT"
echo "Backup Location: $BACKUP_DIR"
echo ""

print_info "Website URL (depends on nginx configuration):"
echo "  http://wapro.ai"
echo "  or"
echo "  http://$REMOTE_HOST"
echo ""

# Cleanup old backups
cleanup_old_backups "$REMOTE_HOST" "$SSH_PORT" "$BACKUP_DIR" 5

print_success "Website deployment completed!"
print_info "Static files deployed successfully - no Node.js server needed"
print_info "Nginx will serve the static files directly"
