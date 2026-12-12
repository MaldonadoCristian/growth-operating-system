import type { PoolClient } from 'pg';

export type ActorType = 'human' | 'agent' | 'system';

export interface AuditEvent {
  actorType: ActorType;
  actorId: string;
  /** Dotted, lowercase: e.g. `project.created`, `post.published`. */
  action: string;
  projectId?: string;
  targetType?: string;
  targetId?: string;
  payload?: Record<string, unknown>;
}

/**
 * Writes inside the caller's tenant transaction, so the audit row commits or
 * rolls back together with the change it describes. The table is append-only.
 */
export async function recordAudit(client: PoolClient, event: AuditEvent): Promise<number> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO audit_events
       (organization_id, project_id, actor_type, actor_id, action, target_type, target_id, payload)
     VALUES (app.current_org(), $1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [
      event.projectId ?? null,
      event.actorType,
      event.actorId,
      event.action,
      event.targetType ?? null,
      event.targetId ?? null,
      JSON.stringify(event.payload ?? {}),
    ],
  );
  return Number(rows[0]?.id);
}
