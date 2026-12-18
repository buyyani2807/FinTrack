/* global process */
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { SEO_ROUTES, SITE_ORIGIN } from './src/features/marketing/seoRoutes.js'

const DEFAULT_API_TARGET = 'https://staging-fintrack.vercel.app'

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Swap one tag's attribute value, e.g. <meta name="description" content="...">.
function setAttr(html, pattern, value) {
  return html.replace(pattern, (_, before, _old, after) => `${before}${esc(value)}${after}`)
}

// Build-time static pages for the public marketing routes. Each gets its own title, description, canonical
// and a readable text snapshot inside #root, so crawlers that don't run JavaScript (and Google's first pass)
// see real content. React's createRoot replaces the snapshot as soon as the app loads.
function seoStaticPages() {
  let outDir = 'dist'
  return {
    name: 'ft-seo-static-pages',
    apply: 'build',
    configResolved(config) { outDir = config.build.outDir },
    closeBundle() {
      const shellPath = path.resolve(outDir, 'index.html')
      if (!fs.existsSync(shellPath)) return
      const shell = fs.readFileSync(shellPath, 'utf8')
      const nav = SEO_ROUTES.filter(r => !['/privacy', '/terms'].includes(r.path))
        .map(r => `<a href="${r.path}">${esc(r.h1 === SEO_ROUTES[0].h1 ? 'Home' : r.title.split(/ [—|] /)[0])}</a>`).join(' · ')
      for (const route of SEO_ROUTES) {
        const url = `${SITE_ORIGIN}${route.path}`
        let html = shell
        html = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(route.title)}</title>`)
        html = setAttr(html, /(<meta name="description" content=")([^"]*)(")/, route.description)
        html = setAttr(html, /(<link rel="canonical" href=")([^"]*)(")/, url)
        html = setAttr(html, /(<meta property="og:url" content=")([^"]*)(")/, url)
        html = setAttr(html, /(<meta property="og:title" content=")([^"]*)(")/, route.title)
        html = setAttr(html, /(<meta property="og:description" content=")([^"]*)(")/, route.description)
        html = setAttr(html, /(<meta name="twitter:title" content=")([^"]*)(")/, route.title)
        html = setAttr(html, /(<meta name="twitter:description" content=")([^"]*)(")/, route.description)
        const body = route.text.map(p => `<p>${esc(p)}</p>`).join('')
        const snapshot = `<div id="root"><main style="max-width:720px;margin:0 auto;padding:48px 20px;font-family:Inter,system-ui,sans-serif;line-height:1.55"><p style="font-weight:700">MyFinTracker</p><h1>${esc(route.h1)}</h1>${body}<nav style="margin-top:24px;font-size:14px">${nav}</nav></main></div>`
        html = html.replace('<div id="root"></div>', snapshot)
        const target = route.path === '/' ? shellPath : path.resolve(outDir, route.path.slice(1), 'index.html')
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, html)
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // /api/* runs as Vercel functions, which `vite dev` cannot serve, so forward it to a deployed backend.
  // Set API_PROXY_TARGET in .env.local to point at a different deployment.
  const apiTarget = env.API_PROXY_TARGET || DEFAULT_API_TARGET
  // Absolute origin for Open Graph / Twitter cards (crawlers need full URLs).
  const appOrigin = String(env.VITE_APP_ORIGIN || DEFAULT_API_TARGET).trim().replace(/\/$/, '')

  return {
    plugins: [
      react(),
      seoStaticPages(),
      {
        name: 'ft-html-app-origin',
        transformIndexHtml(html) {
          return html.replaceAll('%FT_APP_ORIGIN%', appOrigin)
        },
      },
    ],
    server: {
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          configure: proxy => {
            // The refresh cookie is marked Secure; drop that flag so browsers keep it on http://localhost.
            proxy.on('proxyRes', proxyRes => {
              const cookies = proxyRes.headers['set-cookie']
              if (cookies) proxyRes.headers['set-cookie'] = cookies.map(cookie => cookie.replace(/;\s*Secure/gi, ''))
            })
          },
        },
      },
    },
    // `vite preview` would otherwise reuse server.proxy; keep preview (and the Playwright suite) off the real backend.
    preview: { proxy: {} },
  }
})
