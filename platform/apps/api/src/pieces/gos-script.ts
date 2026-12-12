import { z } from 'zod';

/**
 * The script format the GOS production worker understands (gos/script.py,
 * class Script) minus content_id, which GOS assigns. Kept in sync by hand; GOS
 * validates it again against the brand before producing anything.
 */
const Visual = z.object({
  kind: z.enum(['image', 'text_card', 'motion']),
  proposal: z.string(),
  on_screen: z.string(),
  query: z.string(),
  images: z.number().int().min(1).max(4),
  motion: z.object({
    type: z.enum(['', 'kinetic', 'counter', 'swatches', 'list', 'timeline']),
    lines: z.array(z.string()),
  }),
});

export const GosScript = z.object({
  title: z.string().min(3),
  pillar: z.string().min(2),
  hook: z.string().min(3),
  hooks: z.array(z.string()),
  scenes: z.array(z.object({ id: z.number().int(), text: z.string().min(3), visual: Visual })).min(3).max(12),
  cta: z.string().min(3),
  caption: z.string().max(2200),
  hashtags: z.array(z.string()),
  sources: z.array(z.object({ title: z.string(), url: z.string(), claim: z.string() })),
  voice_direction: z.array(z.object({ scene: z.string(), tag: z.string() })),
});
export type GosScript = z.infer<typeof GosScript>;

const str = { type: 'string' } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

/** JSON Schema for structured outputs (every field required, no extra keys). */
export const GOS_SCRIPT_JSON_SCHEMA = obj({
  title: str,
  pillar: str,
  hook: str,
  hooks: { type: 'array', items: str },
  scenes: {
    type: 'array',
    items: obj({
      id: { type: 'integer' },
      text: str,
      visual: obj({
        kind: { type: 'string', enum: ['image', 'text_card', 'motion'] },
        proposal: str,
        on_screen: str,
        query: str,
        images: { type: 'integer' },
        motion: obj({
          type: { type: 'string', enum: ['', 'kinetic', 'counter', 'swatches', 'list', 'timeline'] },
          lines: { type: 'array', items: str },
        }),
      }),
    }),
  },
  cta: str,
  caption: str,
  hashtags: { type: 'array', items: str },
  sources: { type: 'array', items: obj({ title: str, url: str, claim: str }) },
  voice_direction: { type: 'array', items: obj({ scene: str, tag: str }) },
});

export const OUTPUT_FORMATS: Record<string, Record<string, unknown>> = { gos_script: GOS_SCRIPT_JSON_SCHEMA };

export function narrationWords(s: GosScript): number {
  return [...s.scenes.map((x) => x.text), s.cta].join(' ').split(/\s+/).filter(Boolean).length;
}

/** The GOS script.json body: Core's array form of voice_direction becomes GOS's map. */
export function toGosJson(s: GosScript, contentId: string): Record<string, unknown> {
  return {
    content_id: contentId,
    title: s.title,
    pillar: s.pillar,
    hook: s.hook,
    hooks: s.hooks,
    scenes: s.scenes.map((sc) => ({
      id: sc.id,
      text: sc.text,
      visual: {
        kind: sc.visual.kind,
        proposal: sc.visual.proposal,
        on_screen: sc.visual.on_screen,
        query: sc.visual.query,
        images: sc.visual.images,
        motion: sc.visual.kind === 'motion' ? sc.visual.motion : {},
      },
    })),
    cta: s.cta,
    caption: s.caption,
    hashtags: s.hashtags,
    sources: s.sources,
    voice_direction: Object.fromEntries(s.voice_direction.map((v) => [v.scene, v.tag])),
  };
}

/** Human-readable version for the panel and for quality control. */
export function renderScript(s: GosScript, words: { min: number; max: number }): string {
  const n = narrationWords(s);
  const lines = [
    `# ${s.title}`,
    `Pilar: ${s.pillar} · ${n} palabras narradas (objetivo ${words.min}–${words.max})`,
    '',
    'Hooks:',
    ...s.hooks.map((h, i) => `${i + 1}. ${h}${h === s.hook ? '  ← elegido' : ''}`),
    '',
  ];
  for (const sc of s.scenes) {
    const tag = s.voice_direction.find((v) => v.scene === String(sc.id))?.tag;
    lines.push(`Escena ${sc.id}${tag ? ` ${tag}` : ''}: ${sc.text}`);
    const vis = [sc.visual.kind, sc.visual.on_screen && `en pantalla: "${sc.visual.on_screen}"`, sc.visual.query && `buscar: ${sc.visual.query}`]
      .filter(Boolean).join(' · ');
    lines.push(`   Visual (${vis}): ${sc.visual.proposal}`, '');
  }
  lines.push(`CTA: ${s.cta}`, '', 'Caption:', s.caption, s.hashtags.join(' '));
  if (s.sources.length) {
    lines.push('', 'Fuentes:', ...s.sources.map((x) => `- ${x.title} (${x.url})${x.claim ? `: ${x.claim}` : ''}`));
  }
  return lines.join('\n');
}
