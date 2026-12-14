import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { recordAudit } from '../audit/audit-log';
import { TenantDb } from '../db/tenant-db';
import type { RunQueue } from '../queue/run-queue';
import { createRun } from '../runs/run-store';
import { GosScript, renderScript } from './gos-script';

export type Step = 'research' | 'brief' | 'script' | 'review';
export const STEPS: Step[] = ['research', 'brief', 'script', 'review'];
export const STEP_AGENT: Record<Step, string> = {
  research: 'research',
  brief: 'creative-director',
  script: 'scriptwriter',
  review: 'quality-control',
};
export const MAX_REVISIONS = 3;
/** Web searches per research run (US$0.01 each plus the result tokens). */
export const RESEARCH_MAX_SEARCHES = 5;
const SYSTEM_ACTOR = 'creative-pipeline';

export interface PieceRow {
  id: string;
  project_id: string;
  project_name: string;
  brand_profile: string;
  topic: string | null;
  notes: string;
  status: string;
  step: string;
  revision: number;
  research: string | null;
  brief: string | null;
  script: string | null;
  review: string | null;
  script_json: unknown;
  gos_brand: string;
  words_min: number;
  words_max: number;
}

export interface Feedback {
  comment: string;
  previousScript: string;
}

/** The brief each step's agent receives. Earlier outputs travel as context. */
export function stepInput(step: Step, piece: PieceRow, recentTopics: string[], feedback?: Feedback) {
  const context: Record<string, unknown> = { unidad: piece.project_name };
  if (piece.brand_profile) context.perfil_de_marca = piece.brand_profile;
  if (piece.notes) context.notas_del_pedido = piece.notes;
  switch (step) {
    case 'research': {
      const topic = piece.topic
        ? `Tema: ${piece.topic}.`
        : `No hay tema: proponé 3 temas que encajen con la unidad y elegí el mejor.${
            recentTopics.length ? ` Evitá repetir estos temas recientes: ${recentTopics.join('; ')}.` : ''
          }`;
      return {
        brief: `${topic}\nInvestigá la historia para un Reel documental de 30–45 segundos con la búsqueda web: hechos clave con fechas, el ángulo más interesante y, para cada dato, la fuente (título y URL). Preferí fuentes primarias o medios confiables (sitio oficial de la marca, museos, prensa reconocida); Wikipedia solo como punto de partida. Lo que no puedas respaldar con una fuente, marcalo [SIN FUENTE] y no lo uses como dato central. Sé breve: hechos y fuentes, sin relleno.\nTerminá con una línea exacta: TEMA ELEGIDO: <título corto>`,
        context,
        web_search: RESEARCH_MAX_SEARCHES,
      };
    }
    case 'brief':
      return {
        brief: 'Con esta investigación, escribí el brief creativo del Reel (30–45 s, 9:16): ángulo, 3 hooks posibles, estructura por bloques, tono, propuesta visual por bloque y cierre/CTA. Respetá el perfil de marca.',
        context: { ...context, investigacion: piece.research },
      };
    case 'script':
      return {
        brief: `${feedback
          ? `Reescribí el guion aplicando estos cambios pedidos por Cristian: "${feedback.comment}". Mantené lo que funcionaba.`
          : 'Escribí el guion final del Reel según el brief.'}
Formato (JSON, lo produce el video automáticamente):
- Entre ${piece.words_min} y ${piece.words_max} palabras narradas en total (escenas + cta). Frases cortas para leer en voz alta; números escritos en palabras.
- 5 a 10 escenas con id 1, 2, 3…; la escena 1 empieza con el hook elegido. "hooks": 3 opciones, incluida la elegida.
- "pillar": uno de los pilares del perfil de marca (su id).
- visual.kind: "text_card" (on_screen de 2 a 5 palabras), "image" (query en inglés de 2 a 4 palabras con lo que se ve, sin términos de estudio como isolated, macro o flat lay; images 1–4) o "motion" (motion.type kinetic, counter, swatches, list o timeline, con motion.lines; en counter, lines[0] es solo un número entero, p. ej. "38", y lines[1] la etiqueta; montos con decimales o moneda van como kinetic). Campos que no aplican: "" o []. images: 1 si no es imagen.
- visual.proposal: qué se ve y por qué. Nunca presentes una imagen generada como foto histórica real.
- "sources": las fuentes de la investigación (título, URL, qué respalda) para cada dato que uses; no uses datos marcados [SIN FUENTE] ni inventes URLs.
- "voice_direction": etiqueta de interpretación por escena, ej. {"scene":"1","tag":"[intrigued]"} y una con scene "cta".
- "cta": el cierre de la marca. "caption": 2 a 4 líneas con una pregunta. "hashtags": los de la marca.`,
        format: 'gos_script',
        context: {
          ...context, brief: piece.brief, investigacion: piece.research,
          ...(feedback ? { guion_anterior: feedback.previousScript } : {}),
        },
      };
    case 'review':
      return {
        brief: 'Revisá este guion antes de que lo apruebe Cristian. Chequeá: que cumpla el brief, voz de marca, ortografía, duración estimada, datos que requieren fuente y derechos de imágenes o música.',
        context: { ...context, guion: piece.script, brief: piece.brief },
      };
  }
}

const PIECE_SELECT = `SELECT p.id, p.project_id, pr.name AS project_name, pr.brand_profile, p.topic, p.notes,
  p.status, p.step, p.revision, p.research, p.brief, p.script, p.review, p.script_json,
  pr.gos_brand, pr.narration_words_min AS words_min, pr.narration_words_max AS words_max
  FROM content_pieces p JOIN projects pr ON pr.id = p.project_id`;

/**
 * Drives a content piece through research → brief → script → review with one
 * agent run per step, then stops at awaiting_approval. Only a person moves it on.
 */
export class CreativePipeline {
  constructor(
    private readonly db: TenantDb,
    private readonly queue: RunQueue,
  ) {}

  async create(orgId: string, userId: string, projectId: string, req: { topic?: string | undefined; notes?: string | undefined; idempotencyKey: string }) {
    const result = await this.db.withTenant(orgId, async (c) => {
      const project = await c.query('SELECT 1 FROM projects WHERE id = $1', [projectId]);
      if (!project.rowCount) throw new NotFoundException('Project not found');
      return this.createInTx(c, userId, 'human', projectId, req);
    });
    if (result.runId) await this.queue.enqueue({ orgId, runId: result.runId });
    return result;
  }

  /** One piece per daily slot of every project with daily_pieces > 0. Safe to call repeatedly. */
  async createDaily(orgId: string, userId: string, date: string) {
    const results = await this.db.withTenant(orgId, async (c) => {
      const projects = await c.query<{ id: string; daily_pieces: number }>(
        'SELECT id, daily_pieces FROM projects WHERE daily_pieces > 0 ORDER BY name',
      );
      const out = [];
      for (const p of projects.rows) {
        for (let i = 1; i <= p.daily_pieces; i++) {
          out.push(await this.createInTx(c, userId, 'human', p.id, { idempotencyKey: `daily:${p.id}:${date}:${i}` }));
        }
      }
      return out;
    });
    for (const r of results) if (r.runId) await this.queue.enqueue({ orgId, runId: r.runId });
    return results.map((r) => ({ id: r.piece.id, created: r.created }));
  }

  private async createInTx(
    c: PoolClient, userId: string, actorType: 'human' | 'system', projectId: string,
    req: { topic?: string | undefined; notes?: string | undefined; idempotencyKey: string },
  ): Promise<{ piece: { id: string }; created: boolean; runId?: string }> {
    const inserted = await c.query<{ id: string }>(
      `INSERT INTO content_pieces (organization_id, project_id, idempotency_key, topic, notes, requested_by)
       VALUES (app.current_org(), $1, $2, $3, $4, $5)
       ON CONFLICT (organization_id, idempotency_key) DO NOTHING RETURNING id`,
      [projectId, req.idempotencyKey, req.topic ?? null, req.notes ?? '', userId],
    );
    if (!inserted.rowCount) {
      const existing = await c.query<{ id: string; project_id: string }>(
        'SELECT id, project_id FROM content_pieces WHERE idempotency_key = $1', [req.idempotencyKey],
      );
      if (existing.rows[0]!.project_id !== projectId) throw new ConflictException('idempotencyKey already used for another project');
      return { piece: { id: existing.rows[0]!.id }, created: false };
    }
    const pieceId = inserted.rows[0]!.id;
    await recordAudit(c, {
      actorType, actorId: userId, action: 'content_piece.requested', projectId,
      targetType: 'content_piece', targetId: pieceId, payload: { topic: req.topic ?? null },
    });
    const runId = await this.startStep(c, pieceId, 'research');
    return { piece: { id: pieceId }, created: true, runId };
  }

  private async loadPiece(c: PoolClient, pieceId: string, lock = false): Promise<PieceRow | undefined> {
    const { rows } = await c.query<PieceRow>(`${PIECE_SELECT} WHERE p.id = $1${lock ? ' FOR UPDATE OF p' : ''}`, [pieceId]);
    return rows[0];
  }

  private async startStep(c: PoolClient, pieceId: string, step: Step, feedback?: Feedback): Promise<string> {
    const piece = (await this.loadPiece(c, pieceId))!;
    const recent = step === 'research' && !piece.topic
      ? (await c.query<{ topic: string }>(
          `SELECT topic FROM content_pieces WHERE project_id = $1 AND topic IS NOT NULL AND id <> $2
           ORDER BY created_at DESC LIMIT 30`, [piece.project_id, pieceId],
        )).rows.map((r) => r.topic)
      : [];
    const { run } = await createRun(c, {
      projectId: piece.project_id,
      agentKey: STEP_AGENT[step],
      idempotencyKey: `piece:${pieceId}:${step}:r${piece.revision}`,
      requestedBy: SYSTEM_ACTOR,
      actorType: 'system',
      input: stepInput(step, piece, recent, feedback),
      contentPieceId: pieceId,
      pipelineStep: step,
    });
    await c.query('UPDATE content_pieces SET step = $2, updated_at = now() WHERE id = $1', [pieceId, step]);
    return run.id;
  }

  /**
   * Called after a run ends (also for a skipped redelivery). Advances the piece
   * only if this run is the piece's current step, so a duplicate does nothing.
   */
  async onRunFinished(orgId: string, runId: string): Promise<void> {
    const next = await this.db.withTenant(orgId, async (c) => {
      const { rows } = await c.query<{ status: string; output: { text?: string } | null; error: string | null; content_piece_id: string | null; pipeline_step: Step | null }>(
        'SELECT status, output, error, content_piece_id, pipeline_step FROM agent_runs WHERE id = $1', [runId],
      );
      const run = rows[0];
      if (!run?.content_piece_id || !run.pipeline_step || !STEPS.includes(run.pipeline_step)) return undefined;
      const piece = await this.loadPiece(c, run.content_piece_id, true);
      if (!piece || piece.status !== 'in_progress' || piece.step !== run.pipeline_step) return undefined;
      const audit = { actorType: 'system', actorId: SYSTEM_ACTOR, projectId: piece.project_id, targetType: 'content_piece', targetId: piece.id } as const;

      if (run.status === 'failed' || run.status === 'blocked_budget') {
        const status = run.status === 'failed' ? 'failed' : 'blocked_budget';
        await c.query('UPDATE content_pieces SET status = $2, error = $3, updated_at = now() WHERE id = $1',
          [piece.id, status, run.error ?? (status === 'blocked_budget' ? 'Sin presupuesto disponible este mes' : null)]);
        await recordAudit(c, { ...audit, action: `content_piece.${status}`, payload: { step: run.pipeline_step } });
        return undefined;
      }
      if (run.status !== 'succeeded') return undefined;

      let text = run.output?.text ?? '';
      const step = run.pipeline_step;
      if (step === 'script') {
        const parsed = parseScript(text);
        if (!parsed) {
          await c.query("UPDATE content_pieces SET status = 'failed', error = $2, updated_at = now() WHERE id = $1",
            [piece.id, 'El guion no vino en el formato esperado']);
          await recordAudit(c, { ...audit, action: 'content_piece.failed', payload: { step, reason: 'invalid_script_format' } });
          return undefined;
        }
        text = renderScript(parsed, { min: piece.words_min, max: piece.words_max });
        await c.query('UPDATE content_pieces SET script_json = $2 WHERE id = $1', [piece.id, JSON.stringify(parsed)]);
      }
      await c.query(`UPDATE content_pieces SET ${step} = $2, updated_at = now() WHERE id = $1`, [piece.id, text]);
      if (step === 'research' && !piece.topic) {
        const chosen = /TEMA ELEGIDO:\s*(.+)/.exec(text)?.[1]?.trim().slice(0, 200);
        if (chosen) await c.query('UPDATE content_pieces SET topic = $2 WHERE id = $1', [piece.id, chosen]);
      }
      const following = STEPS[STEPS.indexOf(step) + 1];
      if (!following) {
        await c.query("UPDATE content_pieces SET status = 'awaiting_approval', step = 'done', updated_at = now() WHERE id = $1", [piece.id]);
        await recordAudit(c, { ...audit, action: 'content_piece.ready_for_approval', payload: { revision: piece.revision } });
        return undefined;
      }
      return this.startStep(c, piece.id, following);
    });
    if (next) await this.queue.enqueue({ orgId, runId: next });
  }

  /** A person's decision. Changes requested sends the script back to the scriptwriter. */
  async decide(orgId: string, userId: string, pieceId: string, decision: 'approved' | 'changes_requested' | 'rejected', comment: string) {
    const next = await this.db.withTenant(orgId, async (c) => {
      const piece = await this.loadPiece(c, pieceId, true);
      if (!piece) throw new NotFoundException();
      if (piece.status !== 'awaiting_approval') throw new ConflictException('The piece is not awaiting approval');
      if (decision === 'changes_requested') {
        if (!comment.trim()) throw new BadRequestException('Say what to change');
        if (piece.revision >= MAX_REVISIONS) throw new ConflictException(`Max ${MAX_REVISIONS} revisions; approve or reject`);
      }
      const approval = await c.query<{ id: string }>(
        `INSERT INTO approvals (organization_id, content_piece_id, revision, decision, comment, decided_by)
         VALUES (app.current_org(), $1, $2, $3, $4, $5) RETURNING id`,
        [pieceId, piece.revision, decision, comment, userId],
      );
      await recordAudit(c, {
        actorType: 'human', actorId: userId, action: `content_piece.${decision}`, projectId: piece.project_id,
        targetType: 'content_piece', targetId: pieceId, payload: { revision: piece.revision },
      });
      if (decision !== 'changes_requested') {
        await c.query('UPDATE content_pieces SET status = $2, updated_at = now() WHERE id = $1', [pieceId, decision]);
        if (decision === 'approved' && piece.script_json) {
          // The approval is the go-ahead to produce this exact script; GOS records who approved it.
          await c.query(
            `INSERT INTO production_jobs (organization_id, project_id, content_piece_id, approval_id, gos_brand, script_json, approved_by_name)
             SELECT app.current_org(), $1, $2, $3, $4, $5, display_name FROM users WHERE id = $6`,
            [piece.project_id, pieceId, approval.rows[0]!.id, piece.gos_brand, JSON.stringify(piece.script_json), userId],
          );
          await recordAudit(c, {
            actorType: 'system', actorId: SYSTEM_ACTOR, action: 'production_job.queued', projectId: piece.project_id,
            targetType: 'content_piece', targetId: pieceId,
          });
        }
        return undefined;
      }
      await c.query(
        "UPDATE content_pieces SET status = 'in_progress', revision = revision + 1, review = NULL, updated_at = now() WHERE id = $1",
        [pieceId],
      );
      return this.startStep(c, pieceId, 'script', { comment, previousScript: piece.script ?? '' });
    });
    if (next) await this.queue.enqueue({ orgId, runId: next });
  }
}

function parseScript(text: string): GosScript | undefined {
  try {
    const parsed = GosScript.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
