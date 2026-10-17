import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AUTH_SETTINGS, type AuthSettings } from '../auth/auth-settings.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const SIGNED_REQUEST = 'signedRequest';

/**
 * A route that a server calls rather than a browser, with no session, and that checks a signature on
 * the request instead: the Stripe webhook. The origin check doesn't apply to it.
 */
export const SignedRequest = () => SetMetadata(SIGNED_REQUEST, true);

interface IncomingRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * CSRF defence for the API's own state-changing routes (docs/security.md §5); Better Auth guards
 * /api/auth/* itself. The request must come from the web origin or a trusted one, and a body must be
 * JSON or multipart, which a cross-site form can't send without a preflight.
 */
@Injectable()
export class SameOriginGuard implements CanActivate {
  private readonly trusted: Set<string>;

  constructor(
    @Inject(AUTH_SETTINGS) settings: AuthSettings,
    private readonly reflector: Reflector,
  ) {
    this.trusted = new Set(
      [settings.baseURL, ...settings.trustedOrigins].map((url) => new URL(url).origin),
    );
  }

  canActivate(execution: ExecutionContext): boolean {
    const { method, headers } = execution.switchToHttp().getRequest<IncomingRequest>();
    if (SAFE_METHODS.has(method) || this.isSignedRequest(execution)) {
      return true;
    }
    const origin = headers.origin;
    if (typeof origin !== 'string' || !this.trusted.has(origin)) {
      throw new ForbiddenException('Invalid origin');
    }
    const hasBody =
      headers['transfer-encoding'] !== undefined || Number(headers['content-length'] ?? 0) > 0;
    const contentType = String(headers['content-type'] ?? '').toLowerCase();
    if (
      hasBody &&
      !contentType.startsWith('application/json') &&
      !contentType.startsWith('multipart/form-data')
    ) {
      throw new UnsupportedMediaTypeException();
    }
    return true;
  }

  private isSignedRequest(execution: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean | undefined>(SIGNED_REQUEST, [
        execution.getHandler(),
        execution.getClass(),
      ]) === true
    );
  }
}
