// Adds the sample data and serves the app. Started by "npm run emulators", which runs
// it inside the Firebase emulators and stops them when it ends.
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedEmulators } from './seedEmulators.js';

const PORT = 8001;
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

await seedEmulators();

const server = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  if (pathname === '/' && searchParams.get('emulator') !== 'true') {
    // Never open the page in cloud mode from here.
    response.writeHead(302, { Location: '/?emulator=true' }).end();
    return;
  }
  const file = pathname === '/' ? '/index.html' : pathname;
  // URL already resolved any "..", so only the page and its public files are served.
  if (file !== '/index.html' && !/^\/app\/public\/[\w./-]+$/.test(file)) {
    response.writeHead(404).end();
    return;
  }
  createReadStream(fileURLToPath(new URL(`../..${file}`, import.meta.url)))
    .on('open', () => response.writeHead(200, {
      'Content-Type': `${TYPES[extname(file)] || 'application/octet-stream'}; charset=utf-8`,
      'Cache-Control': 'no-store',
    }))
    .on('error', () => (response.headersSent ? response.destroy() : response.writeHead(404).end()))
    .pipe(response);
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Is "npm run emulators" running in another window?`
    : error);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`
  Local test mode is ready. Nothing here is saved online.

  App:       http://localhost:${PORT}/?emulator=true
  Database:  http://localhost:4000/firestore

  Admin:     press "Sign in with Google" and choose Local Admin
  Stop:      Ctrl+C (all local data is erased)
`);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
