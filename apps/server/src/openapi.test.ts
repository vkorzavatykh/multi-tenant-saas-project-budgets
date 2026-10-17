import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';
import { configureApi } from './api.js';
import { ApiModule } from './api.module.js';
import { createOpenApiDocument } from './openapi.js';

/** No type at all, or reflection's `Object` for a union: an object with nothing in it. */
function isUntyped(property: object): boolean {
  if (['$ref', 'allOf', 'oneOf', 'anyOf', 'enum'].some((key) => key in property)) {
    return false;
  }
  if (!('type' in property)) {
    return true;
  }
  return (
    property.type === 'object' &&
    !('properties' in property) &&
    !('additionalProperties' in property)
  );
}

let app: INestApplication;
let document: OpenAPIObject;

beforeAll(async () => {
  // As main.openapi.ts builds it: preview mode needs no database or secrets.
  app = configureApi(
    await NestFactory.create(ApiModule, { preview: true, logger: false, bodyParser: false }),
  );
  document = createOpenApiDocument(app);
});

afterAll(async () => {
  await app.close();
});

describe('OpenAPI document', () => {
  it('gives every property a type, so the generated client types it', () => {
    // A union such as `string | null` hides the type from reflection; without `type` in @ApiProperty
    // the property becomes an empty object in the web app's client.
    const untyped = Object.entries(document.components?.schemas ?? {}).flatMap(([name, schema]) =>
      Object.entries(('properties' in schema ? schema.properties : undefined) ?? {})
        .filter(([, property]) => isUntyped(property))
        .map(([property]) => `${name}.${property}`),
    );

    expect(untyped).toEqual([]);
  });
});
