import type { McpServer } from '@modelcontextprotocol/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

type Visual = { frames: number[]; size: number[]; mimeType: 'image/webp'; data: string };
type Expression = {
  curve: string; description: string; source: string; region: string; side: string; cue: string;
  hierarchicalSolve: boolean; dependencies: string[]; fixture_rows: { gui: string; from_value: number; to_value: number; slope: number; cut: number }[];
  visuals: Visual[];
};
export type Reference = { schema: number; snapshot: string; expressions: Expression[] };
const aliases: Record<string, string> = {
  eyelid: 'lid', eyelids: 'lid', lids: 'lid', lips: 'lip', teeth: 'tooth', eyebrows: 'brow', eyebrow: 'brow',
  closing: 'close', closed: 'close', opens: 'open', opening: 'open', widening: 'widen', blinking: 'blink',
  uppermost: 'upper', lowerjaw: 'mandible', shut: 'close', raised: 'raise', lowering: 'lower',
};
function words(value: string) {
  return (value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .map(word => aliases[word] ?? word);
}
function id(value: string) { return value.trim().toLowerCase().replace(/^ctrl_expressions_/, ''); }
function excerpt(text: string) { return text.split(/\s*>?\s*Dependent Control Curves:/i)[0].trim(); }

export function searchExpressions(ref: Reference, query: string, offset: number, limit: number) {
  const exact = ref.expressions.find(row => id(row.curve) === id(query));
  const stop = new Set(['the','a','of','with','and','on','to','for','side']);
  const terms = [...new Set(words(query).filter(word => !stop.has(word)))];
  const scored = exact ? [{ row: exact, score: 1 }] : ref.expressions.flatMap(row => {
    const fields = [words(row.curve), words([row.region,row.side,row.cue].join(' ')), words(excerpt(row.description))];
    if (!terms.length || !terms.every(word => fields.some(field => field.includes(word)))) return [];
    const score = terms.reduce((sum, term) => sum + (fields[0].includes(term) ? 6 : 0) +
      (fields[1].includes(term) ? 4 : 0) + (fields[2].includes(term) ? 1 : 0), 0);
    return [{ row, score }];
  }).sort((a,b) => b.score-a.score || a.row.curve.localeCompare(b.row.curve));
  return { snapshot: ref.snapshot, total: scored.length, nextOffset: offset+limit < scored.length ? offset+limit : null,
    results: scored.slice(offset,offset+limit).map(({row}) => ({ curve: row.curve, region: row.region, side: row.side, cue: row.cue.trim() })) };
}

export function readExpression(ref: Reference, curve: string, visual: boolean) {
  const row = ref.expressions.find(item => id(item.curve) === id(curve));
  if (!row) return { isError: true, content: [{ type: 'text' as const, text: 'Unknown curve. Use search_expressions to find an exact name.' }] };
  const record = { curve: row.curve, description: excerpt(row.description), region: row.region, side: row.side,
    hierarchicalSolve: row.hierarchicalSolve, listedDependencies: row.dependencies, fixtureGui: row.fixture_rows,
    snapshot: ref.snapshot, source: row.source, visualCount: row.visuals.length,
    ...(visual ? { panels: 'Left to right: starting pose, intermediate movement, greatest visible change. Frame indices are zero-based.',
      sourceFrames: row.visuals.map(image => image.frames) } : {}) };
  return { content: [{ type: 'text' as const, text: JSON.stringify(record) },
    ...(visual ? row.visuals.map(({data,mimeType}) => ({ type: 'image' as const, data, mimeType })) : [])] };
}

let reference: Promise<Reference> | undefined;
async function loadReference(): Promise<Reference> {
  if (!reference) {
    const root = process.env.LAMBDA_TASK_ROOT || process.cwd();
    reference = readFile(path.join(root, '.agent-reference', 'expressions-v1.json'), 'utf8').then(text => {
      const ref: Reference = JSON.parse(text);
      if (ref.schema !== 1 || !ref.expressions.length) throw new Error('Unsupported expression snapshot');
      return ref;
    }).catch(error => { reference = undefined; throw error; });
  }
  return reference;
}

export function registerExpressions(server: McpServer) {
  const annotations = { readOnlyHint: true };
  server.registerTool('search_expressions', {
    description: 'Find MetaHuman facial expressions by exact curve name, facial region, side or movement cue. Returns short text matches. Use read_expression for one result.',
    inputSchema: z.object({ query: z.string().trim().min(1).max(180), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(12).default(5) }), annotations,
  }, async ({query,offset,limit}) => ({ content: [{ type: 'text', text: JSON.stringify(searchExpressions(await loadReference(),query,offset,limit)) }] }));
  server.registerTool('read_expression', {
    description: 'Read one archived MetaHuman expression, its dependencies, source citation and candidate fixture GUI rows. Set visual=true only to inspect the three-panel movement preview. Verify mappings on the active rig.',
    inputSchema: z.object({ curve: z.string().trim().min(1).max(100), visual: z.boolean().default(false) }), annotations,
  }, async ({curve,visual}) => readExpression(await loadReference(),curve,visual));
}
