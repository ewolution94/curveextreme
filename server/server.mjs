// Production server: the rooms over WebSockets (/ws) and the saved feel profiles (server/app.mjs) on
// Folio's shared server (vendor/ewo/server), which brings the built page from ../dist, the headers, the
// Census and feedback forwarders and Dashboard's defaults (the manifest is public/ewo.config.json, read
// from there when there's no build yet: the unit tests start this server without one). No dependencies.
//
//   PORT=8080 HOST=0.0.0.0 DATA_DIR=./data node server/server.mjs
//
// The environment variables are in the README.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameServer } from './app.mjs';
import { serve } from '../vendor/ewo/server/serve.mjs';

const root = new URL('..', import.meta.url);
const game = createGameServer({ dataDir: process.env.DATA_DIR ?? path.resolve(fileURLToPath(new URL('data', root))) });

await serve({
  name: 'CurveExtreme',
  slug: 'curveextreme',
  root,
  census: process.env.CURVEEXTREME_CENSUS,
  handlers: [game.handle],
  upgrade: game.upgrade,
  // The open sockets first: they'd hold the shutdown up.
  close: () => game.close(),
});
