import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  output: 'export', // Enable static export.
  images: {
    unoptimized: true, // Static exports require image optimization to be disabled.
  },
};

export default withNextIntl(nextConfig);
