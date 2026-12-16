# Wapro App Deployment Guide

## Overview

The wapro-app is a Next.js 14 application with i18n support, deployed as a server-side rendered (SSR) application using PM2 process management.

## Prerequisites

- Node.js 18+ and npm installed
- Remote server access with SSH
- PM2 installed on remote server (`npm install -g pm2`)
- Build tool: Node.js with sufficient memory (configured for 4GB)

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
