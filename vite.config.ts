import { defineConfig } from 'vite'
import { review } from './scripts/review.js'

/** The old site is not built any more. On this computer "npm run dev -- old" still shows it, from old.html. */
const old = !!process.env.OLD
export default defineConfig({
  plugins: old ? [review()] : [],
  optimizeDeps: { entries: [old ? 'old.html' : 'index.html'] },
  build: {
    // The content policy in vercel.json only lets files through. A picture written into the styles is blocked.
    assetsInlineLimit: (file) => (/[\\/]next[\\/]art[\\/]/.test(file) ? false : undefined),
  },
})
