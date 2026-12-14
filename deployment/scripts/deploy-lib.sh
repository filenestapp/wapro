#!/bin/bash

################################################################################
# Deployment Library - Common Functions
# Used by all deployment scripts
################################################################################

# Colors for output
export RED='\033[0;31m'
export GREEN='\033[0;32m'
export YELLOW='\033[1;33m'
export BLUE='\033[0;34m'
export NC='\033[0m' # No Color

# Print colored messages
print_info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

print_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

print_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

print_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

print_header() {
    local message="$1"
    local width=70
    echo ""
    echo "$(printf '=%.0s' $(seq 1 $width))"
    echo "  $message"
    echo "$(printf '=%.0s' $(seq 1 $width))"
    echo ""
}

# Test SSH connection
test_ssh_connection() {
    local host="$1"
    local port="${2:-22}"

    print_info "Testing SSH connection to $host:$port..."
    if ssh -p "$port" -o ConnectTimeout=5 -o BatchMode=yes "$host" "exit" 2>/dev/null; then
        print_success "SSH connection successful"
        return 0
    else
        print_warning "SSH connection test failed"
        print_info "This might be due to key authentication or first-time connection"
        return 1
    fi
}

# Create remote directory
create_remote_dir() {
    local host="$1"
    local port="$2"
    local dir="$3"

    print_info "Creating remote directory: $dir"
    ssh -p "$port" "$host" "mkdir -p $dir" || {
        print_error "Failed to create remote directory"
        return 1
    }
    return 0
}

# Backup existing deployment
backup_deployment() {
    local host="$1"
    local port="$2"
    local remote_dir="$3"
    local backup_pattern="$4"

    local timestamp=$(date +"%Y%m%d_%H%M%S")
    local backup_file="backup_${timestamp}.tar.gz"

    print_info "Checking for existing deployment..."
    local exists=$(ssh -p "$port" "$host" "[ -e '$remote_dir/$backup_pattern' ] && echo 'yes' || echo 'no'")

    if [ "$exists" = "yes" ]; then
        print_info "Creating backup..."
        ssh -p "$port" "$host" "cd $remote_dir && tar -czf backups/$backup_file $backup_pattern 2>/dev/null || true"
        print_success "Backup created: $remote_dir/backups/$backup_file"
        return 0
    else
        print_info "No existing deployment to backup"
        return 0
    fi
}

# Cleanup old backups
cleanup_old_backups() {
    local host="$1"
    local port="$2"
    local backup_dir="$3"
    local keep_count="${4:-5}"

    print_info "Cleaning up old backups (keeping last $keep_count)..."
    ssh -p "$port" "$host" "cd $backup_dir && ls -t backup_*.tar.gz 2>/dev/null | tail -n +$((keep_count + 1)) | xargs rm -f 2>/dev/null || true"
}

# Deploy files using rsync
deploy_files() {
    local source_dir="$1"
    local host="$2"
    local port="$3"
    local dest_dir="$4"
    local exclude_file="$5"

    print_info "Deploying files from $source_dir to $host:$dest_dir..."

    local rsync_cmd="rsync -avz --progress -e 'ssh -p $port'"

    if [ -n "$exclude_file" ] && [ -f "$exclude_file" ]; then
        rsync_cmd="$rsync_cmd --exclude-from=$exclude_file"
    fi

    eval "$rsync_cmd '$source_dir/' '$host:$dest_dir/'" || {
        print_error "File deployment failed"
        return 1
    }

    print_success "Files deployed successfully"
    return 0
}

# Restart systemd service
restart_service() {
    local host="$1"
    local port="$2"
    local service_name="$3"

    print_info "Restarting service: $service_name..."

    # Check if systemd is available
    if ssh -p "$port" "$host" "command -v systemctl &> /dev/null"; then
        if ssh -p "$port" "$host" "sudo systemctl restart $service_name" 2>/dev/null; then
            print_success "Service restarted successfully"
            return 0
        else
            print_warning "Failed to restart service via systemctl"
            print_info "You may need to restart the service manually"
            return 1
        fi
    else
        print_warning "systemd not found on remote server"
        print_info "Please restart the service manually"
        return 1
    fi
}

# Check service status
check_service_status() {
    local host="$1"
    local port="$2"
    local service_name="$3"

    ssh -p "$port" "$host" "sudo systemctl status $service_name --no-pager" 2>/dev/null
}

# Reload nginx
reload_nginx() {
    local host="$1"
    local port="$2"

    print_info "Reloading nginx..."
    if ssh -p "$port" "$host" "sudo nginx -t && (sudo systemctl reload nginx || sudo service nginx reload || sudo /etc/init.d/nginx reload || sudo pkill -HUP nginx)" 2>/dev/null; then
        print_success "Nginx reloaded successfully"
        return 0
    else
        print_warning "Failed to reload nginx"
        return 1
    fi
}

# Load environment configuration
load_env_config() {
    local config_file="$1"
    local environment="$2"

    if [ ! -f "$config_file" ]; then
        print_warning "Configuration file not found: $config_file"
        return 1
    fi

    print_info "Loading configuration for environment: $environment"
    source "$config_file"

    # Set environment-specific variables
    case "$environment" in
        prod|production)
            export DEPLOY_HOST="${PROD_HOST:-$DEPLOY_HOST}"
            export DEPLOY_DIR="${PROD_DIR:-$DEPLOY_DIR}"
            export DEPLOY_PORT="${PROD_PORT:-$DEPLOY_PORT}"
            export DEPLOY_SERVICE="${PROD_SERVICE:-$DEPLOY_SERVICE}"
            export DEPLOY_WEB_ROOT="${PROD_WEB_ROOT:-$DEPLOY_WEB_ROOT}"
            export DEPLOY_WEBSITE_ROOT="${PROD_WEBSITE_ROOT:-$DEPLOY_WEBSITE_ROOT}"
            export DEPLOY_WAPRO_APP_ROOT="${PROD_WAPRO_APP_ROOT:-$DEPLOY_WAPRO_APP_ROOT}"
            ;;
        staging|stage)
            export DEPLOY_HOST="${STAGING_HOST:-$DEPLOY_HOST}"
            export DEPLOY_DIR="${STAGING_DIR:-$DEPLOY_DIR}"
            export DEPLOY_PORT="${STAGING_PORT:-$DEPLOY_PORT}"
            export DEPLOY_SERVICE="${STAGING_SERVICE:-$DEPLOY_SERVICE}"
            export DEPLOY_WEB_ROOT="${STAGING_WEB_ROOT:-$DEPLOY_WEB_ROOT}"
            export DEPLOY_WEBSITE_ROOT="${STAGING_WEBSITE_ROOT:-$DEPLOY_WEBSITE_ROOT}"
            export DEPLOY_WAPRO_APP_ROOT="${STAGING_WAPRO_APP_ROOT:-$DEPLOY_WAPRO_APP_ROOT}"
            ;;
        dev|development)
            export DEPLOY_HOST="${DEV_HOST:-$DEPLOY_HOST}"
            export DEPLOY_DIR="${DEV_DIR:-$DEPLOY_DIR}"
            export DEPLOY_PORT="${DEV_PORT:-$DEPLOY_PORT}"
            export DEPLOY_SERVICE="${DEV_SERVICE:-$DEPLOY_SERVICE}"
            export DEPLOY_WEB_ROOT="${DEV_WEB_ROOT:-$DEPLOY_WEB_ROOT}"
            export DEPLOY_WEBSITE_ROOT="${DEV_WEBSITE_ROOT:-$DEPLOY_WEBSITE_ROOT}"
            export DEPLOY_WAPRO_APP_ROOT="${DEV_WAPRO_APP_ROOT:-$DEPLOY_WAPRO_APP_ROOT}"
            ;;
        *)
            print_error "Unknown environment: $environment"
            return 1
            ;;
    esac

    return 0
}

# Validate required variables
validate_required_vars() {
    local -n vars=$1
    local missing=()

    for var in "${vars[@]}"; do
        if [ -z "${!var}" ]; then
            missing+=("$var")
        fi
    done

    if [ ${#missing[@]} -gt 0 ]; then
        print_error "Missing required variables:"
        for var in "${missing[@]}"; do
            echo "  - $var"
        done
        return 1
    fi

    return 0
}

# Display deployment summary
show_deployment_summary() {
    local host="$1"
    local port="$2"
    local remote_dir="$3"
    local service_name="$4"

    print_header "Deployment Summary"
    echo "Remote Host:     $host:$port"
    echo "Deploy Path:     $remote_dir"
    echo "Service Name:    $service_name"
    echo "Backup Location: $remote_dir/backups/"
    echo ""
}

# Confirm deployment
confirm_deployment() {
    local environment="$1"

    if [ "$environment" = "prod" ] || [ "$environment" = "production" ]; then
        print_warning "You are about to deploy to PRODUCTION!"
        read -p "Are you sure? Type 'yes' to continue: " -r
        if [ "$REPLY" != "yes" ]; then
            print_info "Deployment cancelled"
            return 1
        fi
    fi
    return 0
}

# Export all functions
export -f print_info
export -f print_success
export -f print_warning
export -f print_error
export -f print_header
export -f test_ssh_connection
export -f create_remote_dir
export -f backup_deployment
export -f cleanup_old_backups
export -f deploy_files
export -f restart_service
export -f check_service_status
export -f reload_nginx
export -f load_env_config
export -f validate_required_vars
export -f show_deployment_summary
export -f confirm_deployment
