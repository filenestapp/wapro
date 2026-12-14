#!/bin/bash

################################################################################
# WA Plus Deployment Manager
# Main entry point for deploying server, admin portal, and website
################################################################################

set -e

# Get script directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Load deployment library
source "$SCRIPT_DIR/scripts/deploy-lib.sh"

# Show help
show_help() {
    cat << 'EOF'
WA Plus Deployment Manager

Usage:
  ./deploy.sh [component] [options]

Components:
  server          Deploy backend server
  admin-portal    Deploy admin portal (frontend)
  website         Deploy website (Next.js)
  wapro-app       Deploy wapro app (Next.js SSR)
  all             Deploy server, admin portal, website, and wapro app

Options:
  -e, --env ENV           Environment: prod|staging|dev
  -b, --build             Build before deployment
  -r, --restart           Restart services after deployment
  -n, --nginx             Reload nginx (for admin-portal)
  --dry-run               Show what would be deployed without deploying
  --help                  Show this help message

Examples:
  # Deploy server to production
  ./deploy.sh server -e prod -b -r

  # Deploy admin portal to staging
  ./deploy.sh admin-portal -e staging -b -n

  # Deploy website to production
  ./deploy.sh website -e prod -b -n

  # Deploy wapro app to production
  ./deploy.sh wapro-app -e prod -b -r

  # Deploy everything to production
  ./deploy.sh all -e prod -b -r -n

  # Dry run for production deployment
  ./deploy.sh all -e prod -b --dry-run

Component-specific options:
  Run './deploy.sh [component] --help' for component-specific options
EOF
}

# Parse component
if [ $# -eq 0 ]; then
    show_help
    exit 0
fi

COMPONENT="$1"
shift

case "$COMPONENT" in
    server)
        exec "$SCRIPT_DIR/scripts/deploy-server.sh" "$@"
        ;;
    admin-portal)
        exec "$SCRIPT_DIR/scripts/deploy-admin-portal.sh" "$@"
        ;;
    website)
        exec "$SCRIPT_DIR/scripts/deploy-website.sh" "$@"
        ;;
    wapro-app)
        exec "$SCRIPT_DIR/scripts/deploy-wapro-app.sh" "$@"
        ;;
    all)
        # Parse options for all deployment
        ENVIRONMENT=""
        DO_BUILD=false
        DO_RESTART=false
        DO_NGINX=false
        DRY_RUN=false

        while [[ $# -gt 0 ]]; do
            case $1 in
                -e|--env)
                    ENVIRONMENT="$2"
                    shift 2
                    ;;
                -b|--build)
                    DO_BUILD=true
                    shift
                    ;;
                -r|--restart)
                    DO_RESTART=true
                    shift
                    ;;
                -n|--nginx)
                    DO_NGINX=true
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

        if [ -z "$ENVIRONMENT" ]; then
            print_error "Environment is required for deploying all components"
            print_info "Use -e or --env option"
            exit 1
        fi

        print_header "Deploying All Components"
        echo "Environment: $ENVIRONMENT"
        echo "Build:       $DO_BUILD"
        echo "Restart:     $DO_RESTART"
        echo "Nginx:       $DO_NGINX"
        echo "Dry Run:     $DRY_RUN"
        echo ""

        # Confirm deployment
        confirm_deployment "$ENVIRONMENT" || exit 0

        # Build server deploy options
        SERVER_OPTS="-e $ENVIRONMENT"
        [ "$DO_BUILD" = true ] && SERVER_OPTS="$SERVER_OPTS -b"
        [ "$DO_RESTART" = true ] && SERVER_OPTS="$SERVER_OPTS -r"
        [ "$DRY_RUN" = true ] && SERVER_OPTS="$SERVER_OPTS --dry-run"

        # Build portal deploy options
        PORTAL_OPTS="-e $ENVIRONMENT"
        [ "$DO_BUILD" = true ] && PORTAL_OPTS="$PORTAL_OPTS -b"
        [ "$DO_NGINX" = true ] && PORTAL_OPTS="$PORTAL_OPTS -n"
        [ "$DRY_RUN" = true ] && PORTAL_OPTS="$PORTAL_OPTS --dry-run"

        # Build website deploy options
        WEBSITE_OPTS="-e $ENVIRONMENT"
        [ "$DO_BUILD" = true ] && WEBSITE_OPTS="$WEBSITE_OPTS -b"
        [ "$DO_NGINX" = true ] && WEBSITE_OPTS="$WEBSITE_OPTS -n"
        [ "$DRY_RUN" = true ] && WEBSITE_OPTS="$WEBSITE_OPTS --dry-run"

        # Build wapro-app deploy options
        WAPRO_APP_OPTS="-e $ENVIRONMENT"
        [ "$DO_BUILD" = true ] && WAPRO_APP_OPTS="$WAPRO_APP_OPTS -b"
        [ "$DO_RESTART" = true ] && WAPRO_APP_OPTS="$WAPRO_APP_OPTS -r"
        [ "$DRY_RUN" = true ] && WAPRO_APP_OPTS="$WAPRO_APP_OPTS --dry-run"

        # Deploy server
        print_header "Step 1: Deploying Backend Server"
        "$SCRIPT_DIR/scripts/deploy-server.sh" $SERVER_OPTS

        echo ""
        echo ""

        # Deploy admin portal
        print_header "Step 2: Deploying Admin Portal"
        "$SCRIPT_DIR/scripts/deploy-admin-portal.sh" $PORTAL_OPTS

        echo ""
        echo ""

        # Deploy website
        print_header "Step 3: Deploying Website"
        "$SCRIPT_DIR/scripts/deploy-website.sh" $WEBSITE_OPTS

        echo ""
        echo ""

        # Deploy wapro-app
        print_header "Step 4: Deploying Wapro App (Next.js SSR)"
        "$SCRIPT_DIR/scripts/deploy-wapro-app.sh" $WAPRO_APP_OPTS

        echo ""
        print_success "========================================="
        print_success "All Components Deployed Successfully!"
        print_success "========================================="
        ;;
    --help)
        show_help
        exit 0
        ;;
    *)
        print_error "Unknown component: $COMPONENT"
        echo ""
        show_help
        exit 1
        ;;
esac
