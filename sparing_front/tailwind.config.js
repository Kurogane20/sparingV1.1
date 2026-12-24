/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./resources/**/*.{vue,js,ts,jsx,tsx}",
    "./index.html",
  ],
  theme: {
    extend: {
      colors: {
        // Teal/ink "compliance" palette
        primary: {
          DEFAULT: '#0E7C86',
          dark:    '#0A5A62',
          light:   '#159AA5',
          soft:    '#E4F1F2',
        },
        secondary: {
          DEFAULT: '#1A424C',
          dark:    '#12333B',
          light:   '#2A5C67',
        },
        ink:     '#10272D',
        sidebar: '#082B33',
        // "Bentang air" dashboard (2026-10-27): status band, breach and idle
        // bands, sheet dividers, muted text and the "ok" greens.
        deep:    { DEFAULT: '#0B3640', soft: '#11414B', muted: '#9CC3C0' },
        breach:  { DEFAULT: '#B4532E', band: '#7A2E1A', soft: '#F7E3D8', muted: '#F2C2AE' },
        idle:    '#3E5A62',
        line:    '#E3ECEC',
        muted:   '#5A7378',
        ok:      { DEFAULT: '#1F7A4D', bright: '#4FC3A1' },
        // A reading inside its limit but past the warning threshold.
        near:    '#E3A21A',
        danger:  '#B03030',
        warning: '#9A6B00',
        success: '#1F7A4D',
        info:    '#0E7C86',
      },
      fontFamily: {
        sans: ['Plus Jakarta Sans', 'system-ui', 'sans-serif'],
        mono: ['IBM Plex Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'shimmer':    'shimmer 1.5s infinite',
        'slide-up':   'slideUp 0.4s ease-out',
        'fade-in':    'fadeIn 0.3s ease-out',
      },
      keyframes: {
        shimmer: {
          '0%':   { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        slideUp: {
          '0%':   { opacity: '0', transform: 'translateY(16px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        fadeIn: {
          '0%':   { opacity: '0' },
          '100%': { opacity: '1' },
        },
      },
      backgroundImage: {
        'sidebar-deep': 'linear-gradient(180deg, #0B2F36 0%, #0A2A31 45%, #06191E 100%)',
        'nav-active':   'linear-gradient(90deg, #14706F 0%, #1C7F7D 100%)',
        'band-deep':    'radial-gradient(90% 150% at 100% 0%, #1C7F71 0%, rgba(28,127,113,0) 70%), linear-gradient(100deg, #0B3B3D 0%, #0E4B49 60%, #0F5650 100%)',
        // The same band where it stands upright: beside the login form.
        'band-tall':    'radial-gradient(130% 75% at 100% 0%, #1C7F71 0%, rgba(28,127,113,0) 75%), linear-gradient(165deg, #0B3B3D 0%, #0E4B49 60%, #0F5650 100%)',
        'band-breach':  'radial-gradient(90% 150% at 100% 0%, #93401F 0%, rgba(147,64,31,0) 70%), linear-gradient(100deg, #5F2213 0%, #7A2E1A 100%)',
      },
      boxShadow: {
        'card':    '0 1px 4px rgba(0,0,0,0.06), 0 4px 16px rgba(0,0,0,0.04)',
        'card-md': '0 4px 24px rgba(0,0,0,0.08)',
        'nav':     '0 1px 0 rgba(0,0,0,0.08)',
      },
    },
  },
  plugins: [],
}
