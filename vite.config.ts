import { defineConfig } from 'vite'

// With a relative base, the app also runs from a subfolder.
export default defineConfig({ base: './', worker: { format: 'es' } })
