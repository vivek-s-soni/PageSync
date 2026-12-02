import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    exclude: ['superdoc', '@superdoc/docx-engine'],
  },
  server: {
    port: 5273,
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.VITE_API_PORT || 5200}`,
        changeOrigin: true,
      },
    },
  },
});
