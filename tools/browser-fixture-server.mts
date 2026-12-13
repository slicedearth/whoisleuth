import { pathToFileURL } from 'node:url';
import { app } from '../server.mts';

/** The browser runner uses public fixture credentials; never expose it on the LAN. */
export function startBrowserFixtureServer(port: number) {
  return app.listen(port, '127.0.0.1');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  startBrowserFixtureServer(Number(process.env.PORT));
}
