//* Landing page build (GitHub Pages)
// base './': the site is served from https://<user>.github.io/JungleMesh/, not from the domain root
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

// Several HTML pages: each one must be listed, otherwise Vite only builds index.html
const page = (name) => fileURLToPath(new URL(name, import.meta.url))

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      input: { main: page('index.html'), privacy: page('privacy.html'), codeSigning: page('code-signing.html') }
    }
  },
  // The SCSS reuses the app's variables (../src/renderer/src/styles), outside this folder
  server: { fs: { allow: ['..'] } }
})
