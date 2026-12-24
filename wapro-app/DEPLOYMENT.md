# Wapro App Deployment Guide

## Overview

The wapro-app is a Next.js 14 application with i18n support, deployed as a server-side rendered (SSR) application using PM2 process management.

## Prerequisites

- Node.js 18+ and npm installed
- Remote server access with SSH
- PM2 installed on remote server (`npm install -g pm2`)
- Build tool: Node.js with sufficient memory (configured for 4GB)

## Sign-in configuration

The login page offers Google, email + password (with email-code registration and password reset) and the WhatsApp code sign-in.

Settings (build time in `.env.production`, or at container start for the nginx image, where `docker/40-write-runtime-config.sh` writes both into `runtime-config.js`):

| Variable | Meaning |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | The API origin, e.g. `https://api.example.com`. The nginx image has no `/api` proxy, so set it there. A runtime value, even an empty one, replaces the build-time value. |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | The public Google OAuth **web** client ID, one the server accepts (`GOOGLE_OAUTH_CLIENT_ID(S)`). Empty hides "Continue with Google". A runtime value, even an empty one, replaces the build-time value. |

Also needed:

- The app's origin (for example `https://app.example.com`, and `http://localhost:3002` for development) in that Google client's **Authorized JavaScript origins**. Serve the app over HTTPS. If you add `Cross-Origin-Opener-Policy` or a Content Security Policy, allow Google's sign-in popup (`same-origin-allow-popups`) and `https://accounts.google.com`.
- The API must allow the app's origin in CORS, and answer the auth endpoints directly (sign-in requests do not follow redirects).
- Email codes need the server's mail settings (`RESEND_API_KEY`, `MAIL_FROM`).
- An account reaches WhatsApp only through the first WhatsApp number connected to it in the WAPro extension. An account without one is asked to connect WhatsApp first and is not signed in.
- Rollout: the server asks for the email code at sign-up by default (`AUTH_EMAIL_CODE_REQUIRED`). Existing accounts with an unverified email can still sign in here. Requiring a verified email for them is server work (#64).

## Quick Start

### 1. Development

```bash
# Install dependencies
npm install

# Run development server
npm run dev

# Access at http://localhost:3002
```

### 2. Production Build

```bash
# Build for production
npm run build

# Start production server
npm start

# Or use PM2 locally
pm2 start ecosystem.config.js
```

### 3. Deploy to Production

```bash
# From project root, deploy to production
cd deployment
./scripts/deploy-wapro-app.sh -e prod -b -r

# Or deploy with explicit host
./scripts/deploy-wapro-app.sh -h user@server.com -b -r
```

## Deployment Options

```bash
./scripts/deploy-wapro-app.sh [options]

Options:
  -h, --host HOST          Remote host (e.g., user@server.com)
  -p, --port PORT          SSH port (default: 22)
  -d, --dir DIR           Remote app directory (default: /var/www/wapro-app)
  -e, --env ENV           Environment: prod|staging|dev
  -b, --build             Build before deployment
  -r, --restart           Restart PM2 after deployment
  --dry-run               Show what would be deployed without deploying
  --help                  Show help message
```

## Deployment Environments

### Production
- **Host**: <deploy-user>@<server-host> (from config)
- **Directory**: /var/www/wapro-app
- **Port**: 3002
- **PM2 App**: wapro-app

### Staging
- **Directory**: /var/www/wapro-app-staging
- **Configure**: deployment/config/deploy.config

### Development
- **Directory**: /var/www/wapro-app-dev
- **Configure**: deployment/config/deploy.config

## Application Architecture

### Routes
- **`/`** (Static): Login page - pre-rendered for optimal performance
- **`/chats`** (Static): Chats list page - pre-rendered
- **`/chats/[id]`** (Dynamic): Chat detail page - server-rendered on demand

### Internationalization
- **Languages**: English (en), Chinese (zh)
- **Framework**: i18next with react-i18next
- **Detection**: Browser language detection with cookie caching

### Client vs Server Components
- **Server Components**: Layout, pages (performance optimized)
- **Client Components**: ChatDetail, interactive UI elements

## Post-Deployment

### Verify PM2 Status
```bash
ssh <deploy-user>@<server-host> 'pm2 status'
ssh <deploy-user>@<server-host> 'pm2 logs wapro-app'
```

### Restart Application
```bash
ssh <deploy-user>@<server-host> 'pm2 restart wapro-app'
```

### Monitor Application
```bash
ssh <deploy-user>@<server-host> 'pm2 monit'
```

## Nginx Configuration

Configure nginx reverse proxy to forward requests to the Next.js app:

```nginx
server {
    listen 80;
    server_name wapro-app.example.com;

    location / {
        proxy_pass http://localhost:3002;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## Troubleshooting

### Build Fails
```bash
# Clear Next.js cache
rm -rf .next

# Reinstall dependencies
rm -rf node_modules package-lock.json
npm install

# Rebuild
npm run build
```

### Deployment Fails
```bash
# Test SSH connection
ssh -p 22 <deploy-user>@<server-host>

# Check remote disk space
ssh <deploy-user>@<server-host> 'df -h'

# Check PM2 logs on remote
ssh <deploy-user>@<server-host> 'pm2 logs wapro-app --lines 100'
```

### Application Not Accessible
```bash
# Check if PM2 is running
ssh <deploy-user>@<server-host> 'pm2 status'

# Check if port 3002 is listening
ssh <deploy-user>@<server-host> 'netstat -tlnp | grep 3002'

# Check firewall rules
ssh <deploy-user>@<server-host> 'iptables -L -n | grep 3002'
```

## Performance Optimization

### Build Performance
- Memory allocation increased to 4GB: `--max-old-space-size=4096`
- Static pre-rendering for frequently accessed routes
- Image optimization disabled for server compatibility

### Runtime Performance
- PM2 clustering support configured (1 instance)
- Automatic restart on failure
- Log rotation configured

## Maintenance

### Log Rotation
Logs are stored in `/var/log/wapro-app/`:
- `error.log` - Application errors
- `out.log` - Application output

Configure logrotate if needed:
```bash
sudo nano /etc/logrotate.d/wapro-app
```

### Updates
1. Pull latest code
2. Run deployment script with `-b -r` flags
3. Verify deployment status

## Notes

- **Static Export Issue**: Next.js 14.2.21 has known issues with `output: 'export'` and dynamic routes. Using SSR instead provides better functionality and performance.
- **i18n Integration**: Translations work in both SSR and client-side rendering
- **Client Components**: Interactive elements use 'use client' directive for proper functionality
