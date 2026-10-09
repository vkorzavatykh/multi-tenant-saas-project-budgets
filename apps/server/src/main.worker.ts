import { portFromEnv } from './config.js';
import { createWorker } from './worker.js';

const app = await createWorker();
await app.listen(portFromEnv('HEALTH_PORT', 3002));
