import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFile } from 'node:fs/promises';
// @ts-expect-error untyped server module
import { createCensus } from './vendor/ewo/server/census.mjs';
// @ts-expect-error untyped server module
import { createGameServer } from './server/app.mjs';

// The real game server inside Vite's (dev and preview), so `npm run dev` is the whole game on one
// port: the rooms over WebSockets at /ws and the profiles at /api/profiles. Rooms live in this
// process: a restart of the dev server ends the local games.
function gameServer(): Plugin {
  const game = createGameServer({ dataDir: new URL('./data', import.meta.url).pathname });
  const census = createCensus({ site: 'curveextreme' });
  const attach = (s: any) => {
    s.middlewares.use(async (req: any, res: any, next: (e?: unknown) => void) => {
      try {
        if (!(await census(req, res)) && !(await game.handle(req, res))) next();
      } catch (error) {
        next(error);
      }
    });
    s.httpServer?.on('upgrade', (req: any, socket: any, head: any) => {
      // Vite's own socket (hot reload) asks for the 'vite-hmr' protocol; ours is /ws
      if (req.headers['sec-websocket-protocol']?.includes('vite-hmr')) return;
      game.upgrade(req, socket, head);
    });
  };
  return { name: 'curveextreme-server', configureServer: attach, configurePreviewServer: attach };
}

// public/boot.js runs before the first paint (the language, the splash). As a file it would put a network
// round trip in front of the first pixel, which an installed app shows as a white screen, so the build
// writes it into the page (Fundus's pattern). The server allows it by its hash (server/server.mjs).
function inlineBoot(): Plugin {
  return {
    name: 'curveextreme-inline-boot',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      async handler(html) {
        const tag = '<script src="/boot.js"></script>';
        if (!html.includes(tag)) throw new Error('index.html no longer loads /boot.js the same way');
        const code = await readFile('public/boot.js', 'utf8');
        if (/<\/script/i.test(code)) throw new Error('boot.js holds a </script and cannot be inlined');
        return html.replace(tag, () => `<script>\n${code.trimEnd()}\n    </script>`);
      },
    },
  };
}

export default defineConfig({
  plugins: [svelte(), gameServer(), inlineBoot()],
  // Local previews only; the NAS port comes from development/.claude/skills/portainer/ports.json.
  server: { port: 6940, strictPort: true },
  preview: { port: 6941, strictPort: true },
  build: {
    target: 'es2022',
    // no data: URIs: the CSP's font-src and img-src are 'self'
    assetsInlineLimit: 0,
    cssTarget: ['chrome123', 'safari17.5', 'firefox120'],
  },
});
