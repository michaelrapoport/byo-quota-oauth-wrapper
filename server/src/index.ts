import { buildApp } from './app.js';
import { loadServerConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadServerConfig();
  const built = await buildApp({
    config,
    logger: false,
  });

  await built.app.listen({
    host: '127.0.0.1',
    port: config.port,
  });

  const addr = built.app.server.address();
  if (addr && typeof addr !== 'string') {
    built.setBoundPort(addr.port);
    console.log(`[byo-quota-bff] Listening strictly on http://127.0.0.1:${addr.port}`);
  } else {
    console.log(`[byo-quota-bff] Listening strictly on http://127.0.0.1:${config.port}`);
  }

  const shutdown = async () => {
    await built.authManager.cancelPending();
    await built.app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

void main();
