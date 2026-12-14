/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export only for production builds (npm run build)
  // Dev mode (npm run dev) uses standard Next.js with dynamic routing
  ...(process.env.NODE_ENV === 'production' && { output: 'export' }),
  reactStrictMode: true,
  images: {
    unoptimized: true
  },
  experimental: {
    cssChunking: false
  }
}

module.exports = nextConfig
