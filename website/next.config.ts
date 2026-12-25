import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin();

const isDev = process.env.NODE_ENV === 'development';

const nextConfig: NextConfig = {
  // The site ships as a static export served by nginx (docker/default.conf).
  // `next dev` runs without it so that the redirects below work there too.
  output: isDev ? undefined : 'export',
  images: {
    unoptimized: true, // Static exports require image optimization to be disabled.
  },
  ...(isDev && {
    // English has no prefix. nginx redirects old /en links in production.
    redirects: async () => [
      {source: '/en', destination: '/', permanent: true},
      {source: '/en/:path+', destination: '/:path+', permanent: true},
    ],
  }),
};

export default withNextIntl(nextConfig);
