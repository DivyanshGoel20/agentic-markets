import { resolve } from 'node:path';
export default {
  build: { target: 'es2022', rollupOptions: { input: { main: resolve(__dirname, 'index.html'), war: resolve(__dirname, 'war.html') } } },
  server: { watch: { ignored: ['**/public/feed.json'] } },
};
