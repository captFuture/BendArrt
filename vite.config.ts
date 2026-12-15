import { defineConfig } from 'vite'

// Relative base, so the built app also works from a subfolder (e.g. next to Mainsail on the Pi).
export default defineConfig({ base: './', worker: { format: 'es' } })
