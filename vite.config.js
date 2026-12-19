import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// GitHub Pages віддає сайт з /pich/ (явний BASE_PATH у середовищі лишається сильнішим)
const base = process.env.BASE_PATH ?? '/pich/';

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    preact(),
    VitePWA({
      // PK-04: нова версія не перезавантажує сторінку сама — лише плашка «Є нова версія. Оновити» (src/update.js).
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png'],
      manifest: {
        name: 'Піч',
        short_name: 'Піч',
        description: 'Покрокове готування на планшеті',
        lang: 'uk',
        start_url: base,
        scope: base,
        // standalone без примусової орієнтації: на деяких планшетах fullscreen + landscape
        // валить оболонку встановленого застосунку при запуску («Рецепти періодично перестає працювати»)
        display: 'standalone',
        background_color: '#E9F1EC',
        theme_color: '#E4EFEA',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,webp,svg,woff2}'],
        maximumFileSizeToCacheInBytes: 3000000,
        // <base>old/ і <base>next/ — окремі збірки зі своїм офлайн-кешем, їх не підміняємо
        navigateFallbackDenylist: /\/(next|old)\/$/.test(base) ? [] : [new RegExp(`^${base}(next|old)/`)],
      },
    }),
  ],
  build: { target: 'es2020', minify: true, cssMinify: true },
  test: { environment: 'node' },
});
