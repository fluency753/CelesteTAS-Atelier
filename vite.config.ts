import { defineConfig } from 'vite'

export default defineConfig({
  optimizeDeps: { entries: ['index.html'] },
  build: {
    // The content policy in vercel.json only lets files through. A picture written into the styles is blocked.
    assetsInlineLimit: (file) => (/[\\/]next[\\/]art[\\/]/.test(file) ? false : undefined),
  },
})
