/**
 * Метки, которые знает сам плеер. Они сняты с этого самого файла, поэтому точнее любой базы:
 * там у серии бывает десяток версий, и опенинг в них сдвинут на полминуты.
 *
 * Общего вида у таких меток нет, но смысл один: «intro: {start, end}», «opening: {start, stop}»
 * или строка Kodik «01:20-02:51,22:23-25:40».
 */
import type { Kind, Mark } from './marks';

const OPENING = /^(?:intro(?:duction)?|opening|op|skip_?intro|skip_?opening)$/i;
const ENDING = /^(?:outro|ending|ed|credits|skip_?outro|skip_?ending)$/i;
const FROM = ['start', 'from', 'begin', 'startTime', 'start_time'];
const TO = ['end', 'stop', 'to', 'finish', 'endTime', 'end_time'];

const kindOf = (name: unknown): Kind | null => (typeof name !== 'string' ? null : OPENING.test(name.trim()) ? 'op' : ENDING.test(name.trim()) ? 'ed' : null);

/** «85», «01:25», «1:02:03» или число секунд. */
export function seconds(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !/^\s*\d+(?::\d{1,2}){0,2}(?:\.\d+)?\s*$/.test(value)) return NaN;
  return value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

interface Span {
  /** null – плеер не говорит, опенинг это или эндинг. */
  kind: Kind | null;
  start: number;
  end: number;
}

function spanOf(value: unknown, kind: Kind): Span | null {
  let from: unknown;
  let to: unknown;
  if (Array.isArray(value) && value.length === 2) [from, to] = value;
  else if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>;
    from = item[FROM.find((name) => name in item) ?? ''];
    to = item[TO.find((name) => name in item) ?? ''];
  }
  const span = { kind, start: seconds(from), end: seconds(to) };
  return span.end > span.start ? span : null;
}

/** Ближе к началу ответа – про саму серию, глубже – про весь сериал. */
interface Deep extends Span {
  depth: number;
}

const SAME_S = 6;
/** Разные опенинги в одном ответе – это список серий: какой из них наш, не узнать, и гадать нельзя. */
function onlyOwn(spans: Deep[]): Span[] {
  return (['op', 'ed'] as const).flatMap((kind) => {
    const all = spans.filter((span) => span.kind === kind);
    const top = all.filter(({ depth }) => depth === Math.min(...all.map((span) => span.depth)));
    const [first] = top;
    return first && top.every(({ start }) => Math.abs(start - first.start) <= SAME_S) ? [{ kind, start: first.start, end: first.end }] : [];
  });
}

/** Ответ сервера плеера: ищем, где бы метки ни лежали. */
export function spansInJson(body: unknown): Span[] {
  const found: Deep[] = [];
  let left = 20_000;
  const visit = (node: unknown, depth: number): void => {
    left -= 1;
    if (!node || typeof node !== 'object' || depth > 7 || left < 0) return;
    if (!Array.isArray(node)) {
      const item = node as Record<string, unknown>;
      // [{ type: 'opening', start: 80, end: 170 }]
      const own = kindOf(item['type'] ?? item['skipType'] ?? item['name'] ?? item['title']);
      const span = own && spanOf(item['interval'] ?? item, own);
      if (span) found.push({ ...span, depth });
      for (const [name, value] of Object.entries(item)) {
        const kind = kindOf(name);
        const inner = kind && spanOf(value, kind);
        if (inner) found.push({ ...inner, depth });
      }
    }
    for (const value of Object.values(node)) visit(value, depth + 1);
  };
  visit(body, 0);
  return onlyOwn(found);
}

/** Kodik: «[Опенинг]01:20-02:51,22:23-25:40», название в скобках необязательно. */
export function spansInLine(line: string): Span[] {
  return line.split(',').flatMap((part) => {
    const match = /^\s*(?:\[(.+)\])?\s*([\d:]+)\s*-\s*([\d:]+)\s*$/.exec(part);
    if (!match) return [];
    const [, name = '', from, to] = match;
    const span = { kind: /опенинг/i.test(name) ? ('op' as const) : /эндинг/i.test(name) ? ('ed' as const) : kindOf(name), start: seconds(from), end: seconds(to) };
    return span.end > span.start ? [span] : [];
  });
}

/** Метки в тексте страницы плеера: они бывают прямо в его скрипте. */
export function spansInScript(text: string): Span[] {
  const kodik = /parseSkipButtons?\(\s*["']([^"']*)["']/.exec(text)?.[1];
  if (kodik !== undefined) return spansInLine(kodik);
  const found: Deep[] = [];
  for (const [, name, body = ''] of text.matchAll(/["']?\b(intro|opening|outro|ending)["']?\s*:\s*\{([^{}]{5,120})\}/gi)) {
    const values: Record<string, string> = {};
    for (const [, key = '', value = ''] of body.matchAll(/["']?(\w+)["']?\s*:\s*["']?([\d:.]+)/g)) values[key] = value;
    const kind = kindOf(name);
    const span = kind && spanOf(values, kind);
    if (span) found.push({ ...span, depth: 0 });
  }
  return onlyOwn(found);
}

const USUAL_S = 90;
/** Допустимая длина: короче – заставка студии, длиннее – ошибка. Эндинг часто отмечен вместе с анонсом следующей серии. */
const LENGTH: Record<'op' | 'ed', [number, number]> = { op: [20, 200], ed: [20, 360] };

/** Не больше одного опенинга и одного эндинга: ближе всех к полутора минутам. */
export function marksFrom(spans: Span[], duration: number): Mark[] {
  const best = new Map<Kind, Mark>();
  for (const span of spans) {
    const late = span.start > duration / 2;
    const kind = span.kind ?? (late ? 'ed' : 'op');
    if (kind === 'recap' || late !== (kind === 'ed') || !(span.start >= 0) || span.start >= duration) continue;
    const end = Math.min(span.end, duration);
    const length = end - span.start;
    const [min, max] = LENGTH[kind];
    // Конец далеко за концом видео – метки от другого файла.
    if (length < min || length > max || span.end > duration + 5) continue;
    const known = best.get(kind);
    if (known && Math.abs(known.end - known.start - USUAL_S) <= Math.abs(length - USUAL_S)) continue;
    best.set(kind, { kind, start: span.start, end, sure: true });
  }
  return [...best.values()].sort((a, b) => a.start - b.start);
}

/** Метки плеера главнее; чего он не знает, берём из базы. */
export function joinMarks(own: Mark[], base: Mark[]): Mark[] {
  return [...own, ...base.filter((mark) => !own.some(({ kind }) => kind === mark.kind))].sort((a, b) => a.start - b.start);
}
