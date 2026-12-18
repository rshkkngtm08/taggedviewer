import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const rendererSrc = resolve(__dirname, '../../../src/renderer/src')

export default defineConfig({
  root: __dirname,
  base: './',
  plugins: [
    {
      // 既存レンダラーの lib/media.ts だけ PoC 用 (http://media.localhost) に差し替える
      name: 'poc-media-shim',
      enforce: 'pre',
      resolveId(source, importer) {
        if (
          importer &&
          /src[\\/]renderer[\\/]src/.test(importer) &&
          /(^|[\\/])lib[\\/]media(\.ts)?$/.test(source)
        ) {
          return resolve(__dirname, 'media.ts')
        }
        return null
      },
    },
    react(),
  ],
  resolve: {
    alias: {
      '@renderer': rendererSrc,
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
  },
})
