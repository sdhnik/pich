import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// GitHub Pages віддає сайт з /recipes/ — той самий origin, що й у Комори
const base = process.env.BASE_PATH ?? '/recipes/';

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    preact(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png'],
      manifest: {
        name: 'Книга рецептів',
        short_name: 'Рецепти',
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
        // /recipes/next/ і /recipes/old/ — окремі збірки зі своїм офлайн-кешем, їх не підміняємо
        navigateFallbackDenylist: base === '/recipes/' ? [/^\/recipes\/(next|old)\//] : [],
      },
    }),
  ],
  build: { target: 'es2020', minify: true, cssMinify: true },
  test: { environment: 'node' },
});
