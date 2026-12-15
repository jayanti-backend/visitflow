import { createApp } from './bootstrap.js';
import { ENV, type Env } from './config/env.js';

const app = await createApp();
const env = app.get<Env>(ENV);
await app.listen(env.API_PORT);
console.log(`VisitFlow API listening on :${env.API_PORT} (${env.NODE_ENV})`);
