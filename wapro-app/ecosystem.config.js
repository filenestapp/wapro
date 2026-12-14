module.exports = {
  apps: [{
    name: 'wapro-app',
    script: 'node_modules/.bin/next',
    args: 'start -p 3002',
    cwd: '/var/www/wapro-app',
    instances: 1,
    exec_mode: 'fork',
    env: {
      NODE_ENV: 'production',
      PORT: 3002
    },
    error_file: '/var/log/wapro-app/error.log',
    out_file: '/var/log/wapro-app/out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true,
    autorestart: true,
    max_restarts: 10,
    min_uptime: '10s'
  }]
};
