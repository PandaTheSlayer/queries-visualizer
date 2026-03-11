/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        surface: {
          light: '#ffffff',
          dark: '#1e1e2e',
        },
        panel: {
          light: '#f8f9fa',
          dark: '#252536',
        },
      },
    },
  },
  plugins: [],
}
