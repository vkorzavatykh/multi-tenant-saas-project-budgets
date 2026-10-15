import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/** The API's OpenAPI document (ADR-009). packages/contracts generates the web app's client from it. */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  return SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('Project Budgets API').setVersion('0.0.0').build(),
  );
}

/**
 * Serves the document at /api/openapi.json. There is no Swagger UI: its inline scripts and styles
 * wouldn't pass the Content-Security-Policy (docs/security.md §5).
 */
export function publishOpenApiDocument(app: INestApplication): void {
  SwaggerModule.setup('api/openapi', app, () => createOpenApiDocument(app), {
    ui: false,
    raw: ['json'],
    jsonDocumentUrl: 'api/openapi.json',
  });
}
