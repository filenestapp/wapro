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
      screens: {
        // Phones and tablets, where a Chrome extension cannot be installed.
        touch: {raw: '(pointer: coarse)'},
      },
      colors: {
        paper: '#F6F6F8',
        ink: {
          DEFAULT: '#16132B',
          soft: '#46435C',
          mute: '#6B6882',
        },
        grape: {
          50: '#F3F0FF',
          100: '#E8E2FF',
          200: '#D0C5FF',
          500: '#6E4EF6',
          600: '#5B3BEA',
          700: '#4A2BC9',
          800: '#3A2099',
        },
        mint: {
          DEFAULT: '#DDF6E5',
          strong: '#C3EDD0',
        },
        leaf: {
          DEFAULT: '#149A55',
          ink: '#0D7340',
        },
        sun: '#FFCB47',
        line: '#E7E5EE',
      },
      fontFamily: {
        display: ['"Bricolage Grotesque Variable"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        sans: ['"Onest Variable"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        // Major-third scale on a 17px body.
        'body': ['1.0625rem', { lineHeight: '1.65' }],
        'lead': ['1.25rem', { lineHeight: '1.6' }],
        'h3': ['1.375rem', { lineHeight: '1.3' }],
        'h2': ['clamp(2rem, 1.45rem + 2vw, 3.25rem)', { lineHeight: '1.04' }],
        'h1': ['clamp(2.6rem, 1.5rem + 4.4vw, 5rem)', { lineHeight: '0.98' }],
      },
      borderRadius: {
        bubble: '1.25rem',
        panel: '1.75rem',
      },
      boxShadow: {
        bubble: '0 1px 1px rgba(22, 19, 43, 0.08)',
        window: '0 1px 2px rgba(22, 19, 43, 0.06), 0 24px 48px -12px rgba(22, 19, 43, 0.18), 0 60px 120px -40px rgba(74, 43, 201, 0.28)',
        tile: '0 1px 2px rgba(22, 19, 43, 0.05)',
      },
    },
  },
  plugins: [],
} satisfies Config;
