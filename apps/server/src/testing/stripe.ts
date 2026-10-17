// A stand-in for Stripe's API on localhost. The real SDK talks to it over HTTP, so a test sees each
// request as Stripe would get it. A test registers the routes it needs and keeps any state itself.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type Stripe from 'stripe';
import { createStripe } from '../modules/billing/stripe.js';

export interface StripeRequest {
  method: string;
  path: string;
  /** The query string or the form body, nested as the SDK encoded it (`a[b][0]=c`); values are strings. */
  params: Record<string, unknown>;
}

export interface StripeResponse {
  status?: number;
  body: unknown;
}

type Handler = (
  request: StripeRequest,
  match: RegExpExecArray,
) => StripeResponse | Promise<StripeResponse>;

export class FakeStripe {
  readonly requests: StripeRequest[] = [];
  private readonly routes: { method: string; path: RegExp; handler: Handler }[] = [];
  private server: Server | undefined;

  on(method: string, path: RegExp, handler: Handler): this {
    this.routes.push({ method, path, handler });
    return this;
  }

  /** Starts listening and returns a client pointed at it. */
  async start(): Promise<Stripe> {
    const server = createServer((incoming, outgoing) => {
      void this.answer(incoming).then(({ status = 200, body }) => {
        outgoing.writeHead(status, { 'content-type': 'application/json' });
        outgoing.end(JSON.stringify(body));
      });
    });
    this.server = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return createStripe('sk_test_fake', {
      host: '127.0.0.1',
      port,
      protocol: 'http',
      maxNetworkRetries: 0,
    });
  }

  async close(): Promise<void> {
    const server = this.server;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  private async answer(incoming: IncomingMessage): Promise<StripeResponse> {
    const url = new URL(incoming.url ?? '/', 'http://localhost');
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) {
      chunks.push(chunk as Buffer);
    }
    const form = incoming.method === 'GET' ? url.search : Buffer.concat(chunks).toString();
    const request = {
      method: incoming.method ?? 'GET',
      path: url.pathname,
      params: parseParams(form),
    };
    this.requests.push(request);
    for (const route of this.routes) {
      const match = route.method === request.method ? route.path.exec(request.path) : null;
      if (match) {
        return route.handler(request, match);
      }
    }
    return missing(request.path);
  }
}

/** A list response, as Stripe returns it. */
export function list(data: unknown[]): StripeResponse {
  return { body: { object: 'list', data, has_more: false } };
}

/** Stripe's answer for an object that doesn't exist. */
export function missing(id: string): StripeResponse {
  return {
    status: 404,
    body: {
      error: {
        type: 'invalid_request_error',
        code: 'resource_missing',
        message: `No such object: '${id}'`,
      },
    },
  };
}

/** Form fields in Stripe's bracket notation as nested objects, with `[0]`, `[1]`… as arrays. */
export function parseParams(form: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [key, value] of new URLSearchParams(form)) {
    const [head = '', ...rest] = key.split('[');
    const path = [head, ...rest.map((segment) => segment.slice(0, -1))];
    let node = root;
    for (const segment of path.slice(0, -1)) {
      const next = node[segment];
      if (typeof next === 'object' && next !== null) {
        node = next as Record<string, unknown>;
      } else {
        const created: Record<string, unknown> = {};
        node[segment] = created;
        node = created;
      }
    }
    node[path[path.length - 1] ?? ''] = value;
  }
  return withArrays(root) as Record<string, unknown>;
}

function withArrays(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const entries = Object.entries(value).map(([key, item]) => [key, withArrays(item)] as const);
  const indexed = entries.length > 0 && entries.every(([key], index) => key === String(index));
  return indexed ? entries.map(([, item]) => item) : Object.fromEntries(entries);
}
