import type { Config } from "tailwindcss";

// WA Pro design tokens.
// The site borrows the vocabulary of a chat app: bubbles, read ticks, unread
// badges. Grape matches the accent used in the product UI; mint and leaf are
// the "sent message" colors; sun is reserved for small badges.
export default {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: '#F6F4FF',
        ink: {
          DEFAULT: '#211C4A',
          soft: '#4A4570',
          mute: '#6E6A8F',
        },
        grape: {
          50: '#F1ECFF',
          100: '#E4DAFF',
          200: '#CBB8FF',
          500: '#7B52F5',
          600: '#6A3DF0',
          700: '#5527D6',
          800: '#4219AD',
        },
        mint: {
          DEFAULT: '#DDF8E6',
          strong: '#BFF0D0',
        },
        leaf: {
          DEFAULT: '#0E9F55',
          ink: '#0B7A42',
        },
        sun: '#FFD44D',
        line: '#E3DEF5',
      },
      fontFamily: {
        display: ['Gabarito', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        sans: ['Onest', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        // Major-third scale on a 17px body.
        'body': ['1.0625rem', { lineHeight: '1.65' }],
        'lead': ['1.25rem', { lineHeight: '1.6' }],
        'h3': ['1.375rem', { lineHeight: '1.3' }],
        'h2': ['clamp(2rem, 1.4rem + 2.2vw, 3rem)', { lineHeight: '1.08' }],
        'h1': ['clamp(2.75rem, 1.6rem + 4.6vw, 4.75rem)', { lineHeight: '1.02' }],
      },
      borderRadius: {
        bubble: '1.25rem',
        panel: '1.75rem',
      },
      boxShadow: {
        bubble: '0 1px 0 rgba(33, 28, 74, 0.08)',
        window: '0 30px 60px -30px rgba(66, 25, 173, 0.35)',
      },
    },
  },
  plugins: [],
} satisfies Config;
