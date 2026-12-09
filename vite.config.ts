import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command, isPreview }) => ({
  // GitHub Pages serve l'app da https://<utente>.github.io/app-appunti/
  base: command === 'build' || isPreview ? '/app-appunti/' : '/',
  // Data della build, mostrata in fondo alla libreria: si vede subito se l'iPad ha l'ultima versione.
  define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
  plugins: [
    VitePWA({
      // 'prompt': la versione nuova aspetta, e main.ts la applica quando si è nella libreria (ricaricando la pagina).
      // Con 'autoUpdate' sostituirebbe subito la cache e l'app aperta perderebbe i pezzi caricati dopo (PDF, backup).
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'icon-180.png'],
      workbox: {
        // Anche il worker di pdf.js (.mjs), così import e sfondi PDF funzionano offline.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png}'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
      manifest: {
        name: 'Appunti',
        lang: 'it',
        short_name: 'Appunti',
        display: 'standalone',
        background_color: '#d6d6db',
        theme_color: '#d6d6db',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
}));
