import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-supabase': ['@supabase/supabase-js'],
          'vendor-pdf': ['jspdf'],
          'vendor-icons': ['lucide-react'],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    ...(process.env.VITE_LEGACY_PROXY === 'true'
      ? {
          proxy: {
            '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true },
            '/static': { target: 'http://127.0.0.1:8000', changeOrigin: true },
          },
        }
      : {}),
  },
});
