import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { MemoryStore } from './db/memory-store.js';
import { PostgresStore } from './db/postgres-store.js';
import type { DataStore } from './db/store.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const store: DataStore = config.databaseUrl ? new PostgresStore(config.databaseUrl) : new MemoryStore();
  await store.init();

  const app = createApp({ config, store });
  const server = app.listen(config.port, () => {
    console.log(`[saas-server] listening on port ${config.port} (${config.nodeEnv}, store=${config.databaseUrl ? 'postgres' : 'memory'})`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[saas-server] received ${signal}, shutting down`);
    const forceExit = setTimeout(() => {
      console.error('[saas-server] forced exit after shutdown timeout');
      process.exit(1);
    }, 10_000);
    forceExit.unref();
    server.close(error => {
      if (error) {
        console.error('[saas-server] error while closing HTTP server', error);
        process.exit(1);
      }
      const closeStore = async (): Promise<void> => {
        if (store instanceof PostgresStore) await store.close();
      };
      void closeStore()
        .catch(storeError => console.error('[saas-server] error while closing store', storeError))
        .finally(() => process.exit(0));
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch(error => {
  console.error('[saas-server] failed to start', error);
  process.exit(1);
});
