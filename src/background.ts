import type { RawMark } from './shared/marks';
import type { MarksRequest, MarksResponse } from './shared/messages';

const API = 'https://api.aniskip.com/v2/skip-times';
const TYPES = ['op', 'ed', 'mixed-op', 'mixed-ed', 'recap'];
const HOUR = 3600_000;
/** Нашлось – помним неделю; пусто – спросим снова через несколько часов: метки добавляют в день выхода. */
const KEEP = { found: 7 * 24 * HOUR, empty: 6 * HOUR };

interface Cached {
  at: number;
  marks: RawMark[];
}

async function ask(malId: number, episode: number, length: number): Promise<RawMark[]> {
  const query = [...TYPES.map((type) => `types[]=${type}`), `episodeLength=${length}`].join('&');
  const response = await fetch(`${API}/${malId}/${episode}?${query}`, { signal: AbortSignal.timeout(10_000), credentials: 'omit' });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`AniSkip: ${response.status}`);
  const body = (await response.json()) as { found?: boolean; results?: RawMark[] };
  return body.found ? (body.results ?? []) : [];
}

async function marks({ malId, episode, duration }: MarksRequest): Promise<RawMark[]> {
  const key = `aniskip:${malId}:${episode}:${Math.round(duration)}`;
  const cached = (await chrome.storage.local.get(key))[key] as Cached | undefined;
  if (cached && Date.now() - cached.at < (cached.marks.length ? KEEP.found : KEEP.empty)) return cached.marks;
  // По точной длине база отдаёт метки этой версии, с нулём – самые популярные. Нужны оба ответа.
  const answers = await Promise.all([ask(malId, episode, duration), ask(malId, episode, 0)]);
  const found = answers.flat();
  await chrome.storage.local.set({ [key]: { at: Date.now(), marks: found } satisfies Cached });
  return found;
}

chrome.runtime.onMessage.addListener((message: MarksRequest, _sender, reply: (response: MarksResponse) => void) => {
  if (message?.type !== 'anirun:marks') return false;
  marks(message).then(
    (found) => reply({ marks: found }),
    (error: unknown) => reply({ error: String(error) }),
  );
  return true;
});
