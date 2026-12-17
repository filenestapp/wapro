import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        wapro: {
          primary: '#5B3BEA',
          primaryHover: '#4A2BC9',
          primaryActive: '#3C20B0',
          primarySoft: '#F3F0FF',
          canvas: '#FAF9FF',
          surface: '#FFFFFF',
          subtle: '#F5F3FC',
          border: '#E8E6F2',
          inkPrimary: '#16132B',
          inkSecondary: '#46435C',
          inkMuted: '#6B6882',
          success: '#16A34A',
          successSoft: '#ECFDF5',
          warning: '#D97706',
          warningSoft: '#FEF3C7',
          danger: '#DC2626',
          dangerSoft: '#FEE2E2',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
    },
  },
}

export default config
