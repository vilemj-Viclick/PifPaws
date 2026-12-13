import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In dev the signaling server runs separately on :8080.
    proxy: { '/ws': { target: 'ws://localhost:8080', ws: true } },
  },
});
