import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
  UnauthorizedException,
} from '@nestjs/common';
import { type Database, setTenantContext } from '@project-budgets/db';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { DATABASE } from '../database/database.module.js';
import { TenantContext } from './tenant-context.js';

/**
 * Runs a signed-in user's request that isn't inside an organisation, such as listing or creating
 * organisations, in one transaction with only the user set: RLS shows the user's own memberships and
 * organisations, nothing else (docs/security.md §4).
 */
@Injectable()
export class UserInterceptor implements NestInterceptor {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly context: TenantContext,
  ) {}

  intercept(execution: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    const user = execution
      .switchToHttp()
      .getRequest<{ user?: { id: string; email: string } | null }>().user;
    if (!user) {
      throw new UnauthorizedException();
    }
    const { id: userId, email: userEmail } = user;
    return from(
      this.db.transaction(async (transaction) => {
        await setTenantContext(transaction, { userId, userEmail });
        return this.context.run({ transaction, userId, userEmail }, () =>
          lastValueFrom(next.handle(), { defaultValue: undefined }),
        );
      }),
    );
  }
}
