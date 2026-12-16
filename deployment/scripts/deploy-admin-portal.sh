#!/bin/bash

################################################################################
# Deploy Admin Portal (Frontend)
# Deploys the React admin portal to remote host
################################################################################

set -e

# Get script directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$(dirname "$SCRIPT_DIR")")"
PORTAL_DIR="$ROOT_DIR/admin-portal"

# Load deployment library
source "$SCRIPT_DIR/deploy-lib.sh"

# Default values
SSH_PORT=22
SOURCE_DIR="$PORTAL_DIR/dist"
WEB_ROOT="/var/www/wa-plus-admin"
NGINX_CONFIG=""
DO_BUILD=false
DO_RELOAD_NGINX=false
DRY_RUN=false
REMOTE_HOST=""
ENVIRONMENT=""

# Show help
show_help() {
    cat << 'EOF'
Deploy Admin Portal (Frontend)

Usage:
  ./deploy-admin-portal.sh [options]

Options:
  -h, --host HOST          Remote host (e.g., user@server.com)
  -p, --port PORT          SSH port (default: 22)
  -d, --dir DIR           Web root directory (default: /var/www/wa-plus-admin)
  -e, --env ENV           Environment: prod|staging|dev
  -b, --build             Build before deployment
  -n, --nginx             Reload nginx after deployment
  --nginx-config FILE     Deploy nginx configuration file
  --dry-run               Show what would be deployed without deploying
  --help                  Show this help message

Examples:
  # Deploy to production using config
  ./deploy-admin-portal.sh -e prod -b -n

  # Deploy with specific host
  ./deploy-admin-portal.sh -h user@server.com -d /var/www/admin -b -n

  # Deploy with nginx config
  ./deploy-admin-portal.sh -e prod -b --nginx-config nginx.conf -n

  # Dry run
  ./deploy-admin-portal.sh -e prod -b --dry-run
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
    WEB_ROOT="$DEPLOY_WEB_ROOT"
    SSH_PORT="${DEPLOY_PORT:-22}"
fi

# Validate required parameters
if [ -z "$REMOTE_HOST" ]; then
    print_error "Remote host is required. Use -h or -e option."
    exit 1
fi

BACKUP_DIR="$(dirname "$WEB_ROOT")/backups/admin-portal"
if [ "${IS_STAGING:-false}" = true ]; then
    BACKUP_DIR="$BACKUP_DIR-staging"
    if [ -n "$NGINX_CONFIG" ]; then
        print_error "Staging cannot replace the production nginx site configuration."
        exit 1
    fi
fi
validate_staging_paths "$WEB_ROOT" "$BACKUP_DIR"

# Show deployment configuration
print_header "Admin Portal Deployment Configuration"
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
    print_info "Building admin portal..."
    cd "$PORTAL_DIR"

    # Install dependencies if needed
    if [ ! -d "node_modules" ]; then
        print_info "Installing dependencies..."
        npm install
    fi

    # Determine build command based on environment
    BUILD_CMD="npm run build"
    case "$ENVIRONMENT" in
        prod|production)
            BUILD_CMD="npm run build:prod"
            print_info "Building for production environment..."
            ;;
        staging|stage)
            BUILD_CMD="npm run build:staging"
            print_info "Building for staging environment..."
            ;;
        dev|development)
            BUILD_CMD="npm run build:dev"
            print_info "Building for development environment..."
            ;;
        *)
            print_info "Building with default configuration..."
            ;;
    esac

    # Build the application
    print_info "Running: $BUILD_CMD"
    $BUILD_CMD

    print_success "Build completed: $SOURCE_DIR"
fi

# Check if source directory exists
if [ ! -d "$SOURCE_DIR" ]; then
    print_error "Source directory not found: $SOURCE_DIR"
    print_info "Try running with --build option"
    exit 1
fi

# Check if dist directory has files
if [ -z "$(ls -A "$SOURCE_DIR")" ]; then
    print_error "Source directory is empty: $SOURCE_DIR"
    print_info "Please build the application first"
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
    echo "  4. Upload files from $SOURCE_DIR to $WEB_ROOT"
    if [ -n "$NGINX_CONFIG" ]; then
        echo "  5. Deploy nginx configuration"
    fi
    if [ "$DO_RELOAD_NGINX" = true ]; then
        echo "  6. Reload nginx"
    fi
    echo ""
    print_info "Files to be deployed:"
    du -sh "$SOURCE_DIR"
    find "$SOURCE_DIR" -type f | wc -l | xargs echo "Total files:"
    exit 0
fi

# Test SSH connection
test_ssh_connection "$REMOTE_HOST" "$SSH_PORT"

# Create remote directories
create_remote_dir "$REMOTE_HOST" "$SSH_PORT" "$BACKUP_DIR"

# Backup existing deployment
backup_deployment "$REMOTE_HOST" "$SSH_PORT" "$(dirname "$WEB_ROOT")" "$(basename "$WEB_ROOT")" "$BACKUP_DIR"
create_remote_dir "$REMOTE_HOST" "$SSH_PORT" "$WEB_ROOT"

# Deploy files
print_info "Deploying admin portal files..."

# Create exclude file for rsync
EXCLUDE_FILE=$(mktemp)
cat > "$EXCLUDE_FILE" << 'EOF'
.git
.gitignore
node_modules
.env
.env.local
.env.*.local
*.log
.DS_Store
EOF

deploy_files "$SOURCE_DIR" "$REMOTE_HOST" "$SSH_PORT" "$WEB_ROOT" "$EXCLUDE_FILE"
rm -f "$EXCLUDE_FILE"

# Set correct permissions
print_info "Setting file permissions..."
# Skip host-managed files such as .user.ini that may be owned by root.
ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo find $WEB_ROOT -mindepth 1 ! -name '.user.ini' -exec chown -h wapro:wapro {} +"
ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo find $WEB_ROOT -type d -exec chmod 755 {} \;"
ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo find $WEB_ROOT -type f ! -name '.user.ini' -exec chmod 644 {} \;"

# Deploy nginx configuration if provided
if [ -n "$NGINX_CONFIG" ] && [ -f "$NGINX_CONFIG" ]; then
    print_info "Deploying nginx configuration..."

    # Backup existing nginx config
    ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo cp /etc/nginx/sites-available/wa-plus-admin /etc/nginx/sites-available/wa-plus-admin.backup 2>/dev/null || true"

    # Upload new config
    scp -P "$SSH_PORT" "$NGINX_CONFIG" "$REMOTE_HOST:/tmp/wa-plus-admin.conf"
    ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo mv /tmp/wa-plus-admin.conf /etc/nginx/sites-available/wa-plus-admin"

    # Enable site if not already enabled
    ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo ln -sf /etc/nginx/sites-available/wa-plus-admin /etc/nginx/sites-enabled/wa-plus-admin 2>/dev/null || true"

    print_success "Nginx configuration deployed"

    # Test nginx configuration
    print_info "Testing nginx configuration..."
    if ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo nginx -t" 2>&1 | grep -q "successful"; then
        print_success "Nginx configuration is valid"
    else
        print_error "Nginx configuration test failed!"
        print_warning "Restoring backup configuration..."
        ssh -p "$SSH_PORT" "$REMOTE_HOST" "sudo cp /etc/nginx/sites-available/wa-plus-admin.backup /etc/nginx/sites-available/wa-plus-admin 2>/dev/null || true"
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

print_info "Admin Portal URL (depends on nginx configuration):"
echo "  http://your-domain.com"
echo "  or"
echo "  http://$REMOTE_HOST"
echo ""

# Cleanup old backups
cleanup_old_backups "$REMOTE_HOST" "$SSH_PORT" "$BACKUP_DIR" 5

print_success "Admin Portal deployment completed!"
