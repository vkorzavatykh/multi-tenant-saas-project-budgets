import { createApi } from './api.js';
import { portFromEnv } from './config.js';

const app = await createApi();
await app.listen(portFromEnv('PORT', 3001));
