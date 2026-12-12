import {
  createParamDecorator,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { TenantDb } from '../db/tenant-db';
import { TENANT_DB } from '../tokens';
import { hashApiToken } from './api-token';

export type Role = 'owner' | 'admin' | 'operator' | 'viewer';
const RANK: Record<Role, number> = { viewer: 0, operator: 1, admin: 2, owner: 3 };

export interface AuthContext {
  userId: string;
  orgId: string;
  role: Role;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bearer token + `x-organization-id`. The token is hashed here and checked by
 * app.authenticate(), which also requires a membership in that organization.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(TENANT_DB) private readonly db: TenantDb) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; auth?: AuthContext }>();
    const header = req.headers['authorization'] ?? '';
    const orgId = req.headers['x-organization-id'] ?? '';
    const match = /^Bearer\s+(\S+)$/.exec(header);
    if (!match || !UUID_RE.test(orgId)) throw new UnauthorizedException();
    const rows = await this.db.withTenant(orgId, async (client) => {
      const res = await client.query<{ user_id: string; role: Role }>(
        'SELECT user_id, role FROM app.authenticate($1, $2)',
        [hashApiToken(match[1]!), orgId],
      );
      return res.rows;
    });
    const row = rows[0];
    if (!row) throw new UnauthorizedException();
    req.auth = { userId: row.user_id, orgId, role: row.role };
    return true;
  }
}

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const auth = ctx.switchToHttp().getRequest<{ auth?: AuthContext }>().auth;
  if (!auth) throw new UnauthorizedException();
  return auth;
});

export function requireRole(auth: AuthContext, minimum: Role): void {
  if (RANK[auth.role] < RANK[minimum]) throw new ForbiddenException(`Requires role ${minimum}`);
}
