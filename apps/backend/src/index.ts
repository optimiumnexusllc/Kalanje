import { config, validateConfig } from './config.js';
import { createApp } from './app.js';
import { runMigrations } from './db/migrate.js';
import { startWorkers } from './lib/workers.js';

validateConfig();
await runMigrations();
const server = createApp().listen(config.port, () => {
  console.log(JSON.stringify({ level: 'info', msg: `API Kalanje démarrée`, port: config.port, role: config.nodeRole, node: config.nodeId }));
});
server.headersTimeout = 65_000;
server.requestTimeout = 120_000;
startWorkers();
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => server.close(() => process.exit(0)));
