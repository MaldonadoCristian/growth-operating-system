import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';

export interface SkillFile {
  name: string;
  description: string;
  instructions: string;
  source: string;
  sha256: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Minimal frontmatter reader: `name` and `description` (inline or `>`/`|` block). */
export function parseSkillMarkdown(text: string, fallbackName: string): { name: string; description: string; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { name: fallbackName, description: '', body: text.trim() };
  const lines = m[1]!.split(/\r?\n/);
  const fields: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(lines[i]!);
    if (!kv) continue;
    let value = kv[2]!.trim();
    if (value === '>' || value === '|' || value === '>-' || value === '|-') {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) block.push(lines[++i]!.trim());
      value = block.join(value.startsWith('>') ? ' ' : '\n');
    }
    fields[kv[1]!] = value.replace(/^["']|["']$/g, '');
  }
  return { name: fields['name'] ?? fallbackName, description: fields['description'] ?? '', body: m[2]!.trim() };
}

async function* findSkillFiles(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* findSkillFiles(full);
    else if (entry.name === 'SKILL.md') yield full;
  }
}

/** Reads every SKILL.md under `root`. Invalid names are returned in `skipped`, never guessed. */
export async function readSkillTree(root: string): Promise<{ skills: SkillFile[]; skipped: string[] }> {
  const skills: SkillFile[] = [];
  const skipped: string[] = [];
  for await (const file of findSkillFiles(root)) {
    const text = await readFile(file, 'utf8');
    const parsed = parseSkillMarkdown(text, basename(dirname(file)));
    if (!NAME_RE.test(parsed.name) || !parsed.body) {
      skipped.push(relative(root, file));
      continue;
    }
    skills.push({
      name: parsed.name,
      description: parsed.description.slice(0, 1000),
      instructions: parsed.body,
      source: relative(root, dirname(dirname(file))) || basename(root),
      sha256: createHash('sha256').update(text).digest('hex'),
    });
  }
  return { skills, skipped };
}
