import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// envDir '..' -> reads the project-root .env (only VITE_* variables reach the browser)
export default defineConfig({
  plugins: [react(), tailwindcss()],
  envDir: '..',
  server: {
    port: 5173,
    // allow v0 / Vercel sandbox previews to reach the dev server
    allowedHosts: ['localhost', '.vercel.run', '.vusercontent.net', '.vercel.app'],
  },
})
