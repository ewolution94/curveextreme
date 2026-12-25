// Production server: the rooms over WebSockets (/ws) and the saved feel profiles (server/app.mjs) on
// Folio's shared server (vendor/ewo/server), which brings the built page from ../dist, the headers, the
// Census and feedback forwarders and Dashboard's defaults (the manifest is public/ewo.config.json, read
// from there when there's no build yet: the unit tests start this server without one). No dependencies.
//
//   PORT=8080 HOST=0.0.0.0 DATA_DIR=./data node server/server.mjs
//
// The environment variables are in the README.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameServer } from './app.mjs';
import { serve } from '../vendor/ewo/server/serve.mjs';

const root = new URL('..', import.meta.url);
const game = createGameServer({ dataDir: process.env.DATA_DIR ?? path.resolve(fileURLToPath(new URL('data', root))) });

// The build writes the pre-paint script (public/boot.js) into the page; the policy names it by its hash.
// Without a build (the room test in CI runs before it) there is no page and nothing to allow.
const built = new URL('../dist/index.html', import.meta.url);
const page = existsSync(built) ? readFileSync(built, 'utf8') : '';
const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);

await serve({
  name: 'CurveExtreme',
  slug: 'curveextreme',
  root,
  census: process.env.CURVEEXTREME_CENSUS,
  handlers: [game.handle],
  csp: { 'script-src': inline },
  upgrade: game.upgrade,
  // The open sockets first: they'd hold the shutdown up.
  close: () => game.close(),
});
