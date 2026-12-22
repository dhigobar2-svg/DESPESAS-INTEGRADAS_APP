import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // PWA: o service worker guarda o "shell" do app (HTML, JS, CSS, ícones)
      // para que ele abra sem internet. Os dados continuam vindo do banco via
      // /api/data quando online e do localStorage quando offline — o service
      // worker NUNCA guarda respostas de /api, senão mostraria dados velhos.
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'auto',
        includeAssets: ['icons/*.png'],
        manifest: {
          id: '/',
          name: 'Despesas Integradas',
          short_name: 'Despesas',
          description:
            'Controle de despesas colaborativo, com sincronização automática e uso offline.',
          lang: 'pt-BR',
          dir: 'ltr',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#f8fafc',
          theme_color: '#059669',
          categories: ['finance', 'productivity'],
          // Atalhos do ícone instalado (pressionar e segurar no Android):
          // caem em /?tela=… e o App.tsx abre direto a tela pedida.
          // Android: o app aparece no menu "Compartilhar" da galeria e do app do
          // banco. O POST é atendido pelo service worker (public/sw-extra.js),
          // sem passar pela rede.
          share_target: {
            action: '/compartilhar',
            method: 'POST',
            enctype: 'multipart/form-data',
            params: {
              title: 'titulo', text: 'texto', url: 'link',
              files: [{name: 'fotos', accept: ['image/*']}],
            },
          },
          shortcuts: [
            {
              name: 'Falar despesa',
              short_name: 'Falar',
              description: 'Lançar despesas narrando',
              url: '/?rapido=voz',
              icons: [{src: '/icons/icon-192.png', sizes: '192x192'}],
            },
            {
              name: 'Contas em aberto',
              short_name: 'Vencimentos',
              description: 'Vencidas e próximas de vencer',
              url: '/?tela=expenses&ver=vencimentos',
              icons: [{src: '/icons/icon-192.png', sizes: '192x192'}],
            },
            {
              name: 'Nova despesa',
              short_name: 'Nova despesa',
              description: 'Lançar uma despesa agora',
              url: '/?tela=expenses&novo=1',
              icons: [{src: '/icons/icon-192.png', sizes: '192x192'}],
            },
            {
              name: 'Entradas / Receitas',
              short_name: 'Entradas',
              description: 'Ver e lançar entradas',
              url: '/?tela=incomes',
              icons: [{src: '/icons/icon-192.png', sizes: '192x192'}],
            },
          ],
          icons: [
            {src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable'},
            {src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'},
          ],
        },
        workbox: {
          // Pré-carrega todo o build, inclusive os chunks das abas lazy — sem
          // isso, abrir "Configurações" offline pela primeira vez quebraria.
          globPatterns: ['**/*.{js,css,html,png,svg,ico,woff,woff2}'],
          // Leitores de foto (~16 MB) e de voz (~24 MB): só baixa quem usa, e fica guardado depois.
          globIgnores: ['ocr/**', 'voz/**', 'sw-extra.js'],
          // Push e compartilhamento: código nosso dentro do SW gerado.
          importScripts: ['/sw-extra.js'],
          navigateFallback: '/index.html',
          // Requisições de dados e do socket jamais podem cair no fallback.
          navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//, /^\/health$/],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          runtimeCaching: [
            {
              urlPattern: ({url, sameOrigin}) => sameOrigin && /^\/(ocr|voz)\//.test(url.pathname),
              handler: 'CacheFirst',
              options: {
                cacheName: 'leitor-de-fotos-v8',
                cacheableResponse: {statuses: [200]},
              },
            },
            {
              // Fonte Inter (importada no index.css): cacheia depois do 1º uso
              // para o app não perder a tipografia offline.
              urlPattern: ({url}) =>
                url.origin === 'https://fonts.googleapis.com' ||
                url.origin === 'https://fonts.gstatic.com',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts',
                expiration: {maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
          ],
        },
        devOptions: {
          // Em desenvolvimento o service worker fica desligado: ele brigaria
          // com o HMR do Vite servindo arquivos antigos do cache.
          enabled: false,
        },
      }),
    ],
    worker: {
      format: 'es' as const,
      // O motor do leitor de fotos já vai compactado em /ocr; a cópia de 15 MB
      // que o pacote emite aqui nunca seria usada.
      plugins: () => [{
        name: 'sem-wasm-repetido',
        generateBundle(_o: unknown, bundle: Record<string, unknown>) {
          for (const nome of Object.keys(bundle)) if (nome.endsWith('.wasm')) delete bundle[nome];
        },
      }],
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
