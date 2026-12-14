/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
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
      }
    },
  },
  plugins: [],
}
