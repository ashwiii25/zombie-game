import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

const FALLBACK_SITE_URL = 'https://dead-frequency.example.com';
const EPHEMERAL_HOST_RE = /(?:^|[./])(ais-dev-|ais-pre-)|^localhost$|^127\.0\.0\.1$/i;

function isValidProductionOrigin(candidate: string): boolean {
  if (!/^https?:\/\//i.test(candidate)) return false;
  try {
    const parsed = new URL(candidate);
    return !EPHEMERAL_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

function resolveSiteUrl(env: Record<string, string>, isBuild: boolean): string {
  const explicitSiteUrl = (env.VITE_SITE_URL || process.env.VITE_SITE_URL || '').trim();
  if (explicitSiteUrl && /^https?:\/\//i.test(explicitSiteUrl)) {
    return explicitSiteUrl.replace(/\/+$/, '');
  }

  const appUrl = (env.APP_URL || process.env.APP_URL || '').trim();
  if (appUrl && isValidProductionOrigin(appUrl)) {
    return appUrl.replace(/\/+$/, '');
  }

  if (isBuild) {
    const ignoredNote = appUrl ? ` (ignored ephemeral preview host "${appUrl}")` : '';
    console.warn(
      `[seo] WARNING: VITE_SITE_URL is not set${ignoredNote}; using fallback origin "${FALLBACK_SITE_URL}". Set VITE_SITE_URL for production deployment.`
    );
  }
  return FALLBACK_SITE_URL;
}

const ROOT_DIR = import.meta.dirname;

export default defineConfig(({mode, command}) => {
  const env = loadEnv(mode, ROOT_DIR, '');
  const siteUrl = resolveSiteUrl(env, command === 'build');
  const buildDate = new Date().toISOString().slice(0, 10);

  const stampPlaceholders = (input: string): string =>
    input.replaceAll('%SITE_URL%', siteUrl).replaceAll('%BUILD_DATE%', buildDate);

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'dead-frequency-seo-injector',
        transformIndexHtml(html: string): string {
          return stampPlaceholders(html);
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          if (!fs.existsSync(distDir)) {
            return;
          }

          const robotsPath = path.join(distDir, 'robots.txt');
          const sitemapPath = path.join(distDir, 'sitemap.xml');

          const robotsContent = fs.existsSync(robotsPath)
            ? stampPlaceholders(fs.readFileSync(robotsPath, 'utf8'))
            : `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
          fs.writeFileSync(robotsPath, robotsContent, 'utf8');

          const sitemapContent = fs.existsSync(sitemapPath)
            ? stampPlaceholders(fs.readFileSync(sitemapPath, 'utf8'))
            : `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${siteUrl}/</loc>\n    <lastmod>${buildDate}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`;
          fs.writeFileSync(sitemapPath, sitemapContent, 'utf8');
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      chunkSizeWarningLimit: 950,
      rollupOptions: {
        output: {
          manualChunks(id: string): string | undefined {
            const norm = id.replace(/\\/g, '/');
            if (norm.includes('/node_modules/three/')) {
              return 'vendor-three';
            }
            if (
              norm.includes('/node_modules/react/') ||
              norm.includes('/node_modules/react-dom/') ||
              norm.includes('/node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
