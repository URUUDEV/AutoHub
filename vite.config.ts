import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  plugins: mode === 'branch-demo' ? [{
    name: 'branch-demo-entry',
    transformIndexHtml: {
      order: 'pre',
      handler: (html: string) => html.replace('/src/main.tsx','/src/branch-demo.tsx')
    }
  }] : [],
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:5080' } },
  build: { outDir: mode === 'branch-demo' ? 'dist' : 'server/wwwroot', emptyOutDir: true }
}));
