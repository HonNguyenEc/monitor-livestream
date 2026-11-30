import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ErrorCode } from '../src/common/constants/error-codes.constants';
import { ReasonCode } from '../src/common/enums/reason-code.enum';
import { AppConfig, appConfig } from '../src/config/app.config';
import { OPENAPI_OUTPUT_FILE } from '../src/openapi/openapi.constants';
import { buildOpenApiDocument } from '../src/openapi/openapi.document';
import { createTestApp } from './helpers/create-test-app';
import { apiPath } from './helpers/http';

const CONTRACT_PATHS = [
  '/health',
  '/shops',
  '/shops/{key}',
  '/shops/{key}/detection/start',
  '/shops/{key}/detection/stop',
  '/shops/{key}/frame',
  '/shopee/seller-account',
  '/monitor',
  '/monitor/start',
  '/monitor/stop',
  '/backend/status',
  '/backend/session',
  '/backend/sync',
  '/settings/layout',
  '/wall',
  '/wall/{key}/refresh',
];

describe('OpenAPI document (e2e)', () => {
  let app: NestFastifyApplication;
  let document: {
    paths: Record<string, unknown>;
    components: {
      schemas: Record<string, { properties: Record<string, Record<string, unknown>> }>;
      securitySchemes: Record<string, unknown>;
    };
  };

  beforeAll(async () => {
    app = await createTestApp();
    const version = app.get<AppConfig>(appConfig.KEY).version;
    // Swagger UI pulls ESM assets Jest cannot load; the document is what the contract depends on.
    document = JSON.parse(JSON.stringify(buildOpenApiDocument(app, version)));
  });

  afterAll(async () => {
    await app.close();
  });

  it('documents every contract route', () => {
    expect(Object.keys(document.paths).sort()).toEqual(CONTRACT_PATHS.map(apiPath).sort());
  });

  it('matches the committed artifact, so npm run openapi:export was not forgotten', () => {
    const committed = JSON.parse(readFileSync(join(process.cwd(), OPENAPI_OUTPUT_FILE), 'utf8'));

    expect(document).toEqual(committed);
  });

  it('documents the app-wide 403 on every operation', () => {
    for (const pathItem of Object.values(document.paths) as Record<
      string,
      { responses: object }
    >[]) {
      for (const operation of Object.values(pathItem)) {
        expect(operation.responses).toHaveProperty('403');
      }
    }
  });

  it('asks for the bearer token on every operation but health', () => {
    expect(document.components.securitySchemes).toEqual({
      bearer: { type: 'http', scheme: 'bearer' },
    });
    for (const [path, pathItem] of Object.entries(document.paths) as [
      string,
      Record<string, { security?: unknown; responses: object }>,
    ][]) {
      const isHealth = path === apiPath('/health');
      for (const operation of Object.values(pathItem)) {
        expect(operation.security).toEqual(isHealth ? undefined : [{ bearer: [] }]);
        expect('401' in operation.responses).toBe(!isHealth);
      }
    }
  });

  it('describes DTO fields, enums and nullability', () => {
    const row = document.components.schemas.ShopRowDto.properties;

    expect(row.status.enum).toEqual([
      'live',
      'offline',
      'unknown',
      'no_signal',
      'checking',
      'not_checked',
    ]);
    expect(JSON.stringify(row.source)).toContain('#/components/schemas/ShopSource');
    expect(document.components.schemas.ShopSource).toMatchObject({
      enum: ['manual', 'brand_tiktok', 'backend'],
    });
    expect(row.channel_id.nullable).toBe(true);
    expect(row.message.nullable).toBe(true);
    expect(row.reason_code.nullable).toBe(true);
    expect(document.components.schemas.ReasonCode).toMatchObject({
      enum: Object.values(ReasonCode),
    });
    expect(JSON.stringify(row.reason_code)).toContain('#/components/schemas/ReasonCode');
    expect(document.components.schemas.ErrorResponseDto.properties.error).toBeDefined();
  });

  it('publishes the error codes as an enum the consumer can generate', () => {
    const codes = document.components.schemas.ErrorCode as unknown as { enum: string[] };

    expect(codes.enum).toEqual(
      expect.arrayContaining([...Object.values(ErrorCode), 'NOT_FOUND', 'INTERNAL_SERVER_ERROR']),
    );
    expect(JSON.stringify(document.components.schemas.ErrorBodyDto.properties.code)).toContain(
      '#/components/schemas/ErrorCode',
    );
  });
});
