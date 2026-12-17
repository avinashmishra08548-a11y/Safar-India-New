import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '.env.local') });
dotenv.config({ path: path.resolve(__dirname, '.env') });

export default defineConfig(({ command }) => {
  return {
    base: '/',
    envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
    plugins: [
      react(), 
      tailwindcss(),
      {
        name: 'webview-stylesheet-compatibility',
        transformIndexHtml(html) {
          if (command !== 'build') return html;
          return html.replace(/<link rel="stylesheet" crossorigin /g, '<link rel="stylesheet" ');
        },
      },
      {
        name: 'api-serverless-middleware',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (req.url) {
              const cleanUrl = req.url.split('?')[0];
              if (cleanUrl === '/.well-known/assetlinks.json') {
                const assetLinksPath = path.resolve(__dirname, 'public/.well-known/assetlinks.json');
                if (fs.existsSync(assetLinksPath)) {
                  const content = fs.readFileSync(assetLinksPath, 'utf-8');
                  res.statusCode = 200;
                  res.setHeader('Content-Type', 'application/json; charset=utf-8');
                  res.setHeader('Access-Control-Allow-Origin', '*');
                  res.setHeader('Cache-Control', 'public, max-age=3600');
                  res.end(content);
                  return;
                }
              }
            }
            if (req.url && req.url.startsWith('/api/')) {
              const urlPath = req.url.split('?')[0];
              try {
                let handlerMod: any;
                if (
                  urlPath === '/api/send-booking-sms' ||
                  urlPath === '/api/booking-notifications' ||
                  urlPath === '/api/assign-driver' ||
                  urlPath === '/api/send-driver-sms' ||
                  urlPath === '/api/send-review-email' ||
                  urlPath === '/api/verify-otp' ||
                  urlPath === '/api/send-sms' ||
                  urlPath === '/api/send-whatsapp'
                ) {
                  handlerMod = await import('./api/send-booking-sms.js');
                } else if (urlPath === '/api/bookings') {
                  handlerMod = await import('./api/bookings.js');
                } else if (
                  urlPath === '/api/cashfree/create-order' ||
                  urlPath === '/api/cashfree/verify-order' ||
                  urlPath === '/api/cashfree/webhook' ||
                  urlPath === '/api/cashfree/cancel-booking' ||
                  urlPath === '/api/payment-gateway'
                ) {
                  handlerMod = await import('./api/payment-gateway.js');
                } else if (urlPath === '/api/maps') {
                  handlerMod = await import('./api/maps.js');
                } else if (urlPath === '/api/calculate-toll') {
                  handlerMod = await import('./api/calculate-toll.js');
                }
                if (handlerMod && handlerMod.default) {
                  let body = '';
                  let bodyBytes = 0;
                  let aborted = false;
                  const MAX_DEV_BODY_BYTES = 1024 * 1024;
                  req.on('data', chunk => {
                    bodyBytes += chunk.length;
                    if (bodyBytes > MAX_DEV_BODY_BYTES) {
                      if (!aborted) {
                        aborted = true;
                        res.statusCode = 413;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ success: false, error: 'Request payload too large.' }));
                      }
                      return;
                    }
                    body += chunk;
                  });
                  req.on('end', async () => {
                    if (aborted) return;
                    (req as any).rawBody = body;
                    try {
                      (req as any).body = body ? JSON.parse(body) : {};
                    } catch {
                      (req as any).body = {};
                    }
                    try {
                      const parsedUrl = new URL(req.url || '/', 'http://localhost:3000');
                      const queryObj: Record<string, string> = {};
                      parsedUrl.searchParams.forEach((v, k) => {
                        queryObj[k] = v;
                      });
                      (req as any).query = { ...queryObj, ...((req as any).query || {}) };
                    } catch {
                      (req as any).query = (req as any).query || {};
                    }
                    (res as any).status = function(code: number) {
                      this.statusCode = code;
                      return this;
                    };
                    (res as any).send = function(data: any) {
                      this.end(data);
                      return this;
                    };
                    (res as any).json = function(data: any) {
                      this.setHeader('Content-Type', 'application/json');
                      this.end(JSON.stringify(data));
                      return this;
                    };
                    await handlerMod.default(req, res);
                  });
                  return;
                }
              } catch (err: any) {
                console.error(`Dev middleware error on ${urlPath}:`, err);
              }
            }
            next();
          });
        }
      }
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      target: 'es2020',
      cssTarget: 'chrome80',
      sourcemap: false,
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('@vis.gl/react-google-maps')) return 'google-maps-vendor';
              if (id.includes('@supabase')) return 'supabase-vendor';
              if (id.includes('jspdf')) return 'pdf-vendor';
              if (id.includes('motion') || id.includes('framer-motion')) return 'motion-vendor';
              if (id.includes('lucide-react')) return 'lucide-icons';
              if (
                id.includes('/react/') ||
                id.includes('/react-dom/') ||
                id.includes('/scheduler/')
              ) {
                return 'react-vendor';
              }
            }
          },
        },
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
