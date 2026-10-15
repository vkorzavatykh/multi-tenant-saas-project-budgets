// Writes the API's OpenAPI document to the file given as the first argument; packages/contracts runs it
// to generate the typed client. Preview mode builds the module graph without running provider
// factories, so no database or secrets are needed.
import { writeFile } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import { configureApi } from './api.js';
import { ApiModule } from './api.module.js';
import { createOpenApiDocument } from './openapi.js';

const [output] = process.argv.slice(2);
if (output === undefined) {
  console.error('Usage: node dist/main.openapi.js <output.json>');
  process.exit(1);
}

const app = configureApi(
  await NestFactory.create(ApiModule, { preview: true, logger: false, bodyParser: false }),
);
await writeFile(output, `${JSON.stringify(createOpenApiDocument(app), null, 2)}\n`);
await app.close();
