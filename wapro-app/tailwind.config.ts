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
        whatsapp: {
          green: '#25D366',
          darkgreen: '#128C7E',
          lightgreen: '#DCF8C6',
          gray: '#ECE5DD',
          darkgray: '#8696A0',
        }
      },
      fontFamily: {
        sans: ['var(--font-opensans)', 'var(--font-inter)', 'sans-serif'],
        heading: ['var(--font-poppins)', 'var(--font-opensans)', 'sans-serif'],
      },
    },
  },
}

export default config
