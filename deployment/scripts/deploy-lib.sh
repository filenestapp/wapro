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

    local backup_dir="${5:-$remote_dir/backups}"
    local timestamp
    timestamp=$(date -u +%Y%m%d_%H%M%S)

    print_info "Backing up existing deployment to $backup_dir..."
    ssh -p "$port" "$host" "set -e
        cd '$remote_dir'
        if [ -e '$backup_pattern' ]; then
            umask 077
            tmp=\$(mktemp '$backup_dir/.backup.XXXXXX')
            trap 'rm -f \"\$tmp\"' EXIT
            tar -czf \"\$tmp\" -- '$backup_pattern'
            ln \"\$tmp\" '$backup_dir/backup_$timestamp.tar.gz'
        fi"
}

# Rotate only completed archives in the same directory used for backup.
cleanup_old_backups() {
    local host="$1"
    local port="$2"
    local backup_dir="$3"
    local keep_count="${4:-5}"

    print_info "Cleaning up old backups (keeping last $keep_count)..."
    ssh -p "$port" "$host" "set -e
        cd '$backup_dir'
        export LC_ALL=C
        set -- backup_[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9].tar.gz
        while [ \"\$#\" -gt '$keep_count' ]; do
            rm -f -- \"\$1\"
            shift
        done"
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
    # shellcheck source=/dev/null
    source "$config_file"
    IS_STAGING=false

    # Resolve legacy production defaults before staging replaces DEPLOY_* values.
    PROD_DIR="${PROD_DIR:-$DEPLOY_DIR}"
    PROD_SERVICE="${PROD_SERVICE:-${DEPLOY_SERVICE:-wa-plus-server}}"
    PROD_WEB_ROOT="${PROD_WEB_ROOT:-${DEPLOY_WEB_ROOT:-/var/www/wa-plus-admin}}"
    PROD_WEBSITE_ROOT="${PROD_WEBSITE_ROOT:-${DEPLOY_WEBSITE_ROOT:-/www/wwwroot/wapro.ai}}"
    PROD_WAPRO_APP_ROOT="${PROD_WAPRO_APP_ROOT:-${DEPLOY_WAPRO_APP_ROOT:-/www/wwwroot/chat.wapro.ai}}"

    # Set environment-specific variables
    case "$environment" in
        prod|production)
            export HEALTH_PORT="${PROD_HEALTH_PORT:-8080}"
            export DEPLOY_HOST="${PROD_HOST:-$DEPLOY_HOST}"
            export DEPLOY_DIR="$PROD_DIR"
            export DEPLOY_PORT="${PROD_PORT:-$DEPLOY_PORT}"
            export DEPLOY_SERVICE="$PROD_SERVICE"
            export DEPLOY_WEB_ROOT="$PROD_WEB_ROOT"
            export DEPLOY_WEBSITE_ROOT="$PROD_WEBSITE_ROOT"
            export DEPLOY_WAPRO_APP_ROOT="$PROD_WAPRO_APP_ROOT"
            ;;
        staging|stage)
            IS_STAGING=true
            DEPLOY_HOST="$STAGING_HOST"
            DEPLOY_PORT="${STAGING_PORT:-22}"
            DEPLOY_DIR="$STAGING_DIR"
            DEPLOY_SERVICE="$STAGING_SERVICE"
            DEPLOY_WEB_ROOT="$STAGING_WEB_ROOT"
            DEPLOY_WEBSITE_ROOT="$STAGING_WEBSITE_ROOT"
            DEPLOY_WAPRO_APP_ROOT="$STAGING_WAPRO_APP_ROOT"
            export HEALTH_PORT="${STAGING_HEALTH_PORT:-8080}"
            ;;
        dev|development)
            export HEALTH_PORT="${DEV_HEALTH_PORT:-8080}"
            export DEPLOY_HOST="${DEV_HOST:-$DEPLOY_HOST}"
            export DEPLOY_DIR="${DEV_DIR:-$DEPLOY_DIR}"
            export DEPLOY_PORT="${DEV_PORT:-$DEPLOY_PORT}"
            export DEPLOY_SERVICE="${DEV_SERVICE:-${DEPLOY_SERVICE:-wa-plus-server}}"
            export DEPLOY_WEB_ROOT="${DEV_WEB_ROOT:-${DEPLOY_WEB_ROOT:-/var/www/wa-plus-admin}}"
            export DEPLOY_WEBSITE_ROOT="${DEV_WEBSITE_ROOT:-${DEPLOY_WEBSITE_ROOT:-/www/wwwroot/wapro.ai}}"
            export DEPLOY_WAPRO_APP_ROOT="${DEV_WAPRO_APP_ROOT:-${DEPLOY_WAPRO_APP_ROOT:-/www/wwwroot/chat.wapro.ai}}"
            ;;
        *)
            print_error "Unknown environment: $environment"
            return 1
            ;;
    esac

    return 0
}

# Reject ambiguous paths before invoking remote commands. Include all production
# components because rsync --delete can also destroy a nested deployment.
validate_staging_paths() {
    [ "${IS_STAGING:-false}" = true ] || return 0
    local target prod
    local production=(
        "${PROD_DIR:-/opt/wa-plus}"
        "$PROD_WEB_ROOT"
        "$PROD_WEBSITE_ROOT"
        "$PROD_WAPRO_APP_ROOT"
        "$(dirname -- "$PROD_WEB_ROOT")/backups/admin-portal"
        "$(dirname -- "$PROD_WEBSITE_ROOT")/backups/website"
    )
    for target in "$@" "${production[@]}"; do
        if [[ ! "$target" =~ ^(/[a-zA-Z0-9_.-]+)+$ || "$target/" == */./* || "$target/" == */../* ]]; then
            print_error "Staging requires explicit, normalized absolute deployment paths."
            return 1
        fi
    done
    for target in "$@"; do
        for prod in "${production[@]}"; do
            if [[ "$target/" == "$prod/"* || "$prod/" == "$target/"* ]]; then
                print_error "Staging path $target overlaps production path $prod."
                return 1
            fi
        done
    done

    # Linux realpath -m resolves existing symlinks even on a first deployment.
    if [ "$DRY_RUN" != true ]; then
        local paths=("$@" "${production[@]}")
        local resolved
        resolved=$(ssh -p "$SSH_PORT" "$REMOTE_HOST" "realpath -m -- ${paths[*]}") || return 1
        if [ "$resolved" != "$(printf '%s\n' "${paths[@]}")" ]; then
            print_error "Staging requires canonical paths without symlink aliases."
            return 1
        fi
    fi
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
