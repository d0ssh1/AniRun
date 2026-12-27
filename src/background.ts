import { bare, pickAnime, type CatalogAnime } from './shared/catalog';
import type { RawMark } from './shared/marks';
import type { FilmNotice, FindRequest, FoundAnime, MarksRequest, MarksResponse, Pending, TabRequest, TopRequest } from './shared/messages';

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

/* ------------------------------ какое это аниме ------------------------------ */

const CATALOG = 'https://shikimori.io/api/animes';

async function search(title: string): Promise<CatalogAnime[]> {
  const query = new URLSearchParams({ search: title, limit: '30' });
  const response = await fetch(`${CATALOG}?${query}`, { signal: AbortSignal.timeout(10_000), credentials: 'omit' });
  if (!response.ok) throw new Error(`Shikimori: ${response.status}`);
  return ((await response.json()) as CatalogAnime[]).filter(({ kind }) => !/^(?:music|pv|cm)$/.test(kind ?? ''));
}

async function find({ titles, season, episode }: FindRequest): Promise<FoundAnime | null> {
  const key = `anime:${JSON.stringify([titles, season])}`;
  const cached = (await chrome.storage.local.get(key))[key] as { at: number; list: CatalogAnime[] } | undefined;
  let list = cached && Date.now() - cached.at < (cached.list.length ? 4 * KEEP.found : KEEP.empty) ? cached.list : null;
  if (!list) {
    list = [];
    for (const title of [...new Set(titles.map(bare))].filter((name) => name.length > 1).slice(0, 3)) {
      list.push(...(await search(title)));
      if (pickAnime(list, titles, season, episode)?.sure) break;
    }
    list = list.map(({ id, name, russian, kind, episodes }) => ({ id, name, russian, kind, episodes }));
    await chrome.storage.local.set({ [key]: { at: Date.now(), list } });
  }
  const picked = pickAnime(list, titles, season, episode);
  return picked && { malId: picked.anime.id, title: picked.anime.russian || picked.anime.name, episodes: picked.anime.episodes ?? 0, sure: picked.sure };
}

/* ------------------- переход между страницами и полный экран ------------------- */

/** Дольше страница с серией не грузится; потом её открыли уже не мы. */
const PENDING_MS = 60_000;
const pendingKey = (tab: number): string => `pending:${tab}`;
const filmKey = (tab: number): string => `film:${tab}`;

interface Film {
  windowId: number;
  /** Каким окно было до нас. */
  state: NonNullable<chrome.windows.Window['state']>;
}

const inSession = async <T>(key: string): Promise<T | undefined> => (await chrome.storage.session.get(key))[key] as T | undefined;

async function arrived(tab: number, keep: boolean): Promise<Pending | null> {
  const key = pendingKey(tab);
  const pending = await inSession<Pending>(key);
  if (!pending || Date.now() - pending.at > PENDING_MS) return null;
  if (!keep) await chrome.storage.session.remove(key);
  return pending;
}

async function tellFrames(tab: number, key: string | null): Promise<void> {
  await chrome.tabs.sendMessage(tab, { type: 'anirun:film-key', key } satisfies FilmNotice).catch(() => undefined);
}

async function startFilm(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || !tab.active) return;
  const { state } = await chrome.windows.get(tab.windowId);
  const known = await inSession<Film>(filmKey(tab.id));
  if (!known) await chrome.storage.session.set({ [filmKey(tab.id)]: { windowId: tab.windowId, state: state === 'fullscreen' ? 'maximized' : (state ?? 'normal') } satisfies Film });
  await chrome.windows.update(tab.windowId, { state: 'fullscreen' });
  await tellFrames(tab.id, crypto.randomUUID());
}

async function endFilm(tab: number): Promise<void> {
  const film = await inSession<Film>(filmKey(tab));
  if (!film) return;
  await chrome.storage.session.remove(filmKey(tab));
  await tellFrames(tab, null);
  const now = await chrome.windows.get(film.windowId).catch(() => null);
  if (now?.state === 'fullscreen') await chrome.windows.update(film.windowId, { state: film.state });
}

async function endOthers(windowId: number, active: number): Promise<void> {
  for (const [key, film] of Object.entries(await chrome.storage.session.get(null))) {
    const tab = Number(/^film:(\d+)$/.exec(key)?.[1] ?? NaN);
    if (tab !== active && (film as Film).windowId === windowId) await endFilm(tab);
  }
}

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => void endOthers(windowId, tabId));
chrome.tabs.onRemoved.addListener((tabId) => void endFilm(tabId).then(() => chrome.storage.session.remove(pendingKey(tabId))));
chrome.tabs.onUpdated.addListener((tabId, { status }) => {
  // Ушли на другую страницу не к следующей серии – полный экран больше ни к чему.
  if (status === 'loading') void arrived(tabId, true).then((pending) => (pending?.full ? undefined : endFilm(tabId)));
});

/* ----------------------------------- просьбы ----------------------------------- */

async function answer(message: MarksRequest | FindRequest | TopRequest | TabRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
  if (message.type === 'anirun:marks') return marks(message).then((found): MarksResponse => ({ marks: found }), (error: unknown): MarksResponse => ({ error: String(error) }));
  if (message.type === 'anirun:find') return find(message);
  const { tab } = sender;
  if (tab?.id === undefined) return null;
  if (message.type === 'anirun:top') return chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
  if (message.type === 'anirun:go') return chrome.tabs.sendMessage(tab.id, message);
  if (message.type === 'anirun:leaving') return chrome.storage.session.set({ [pendingKey(tab.id)]: { ...message.pending, at: Date.now() } satisfies Pending });
  if (message.type === 'anirun:arrived') return arrived(tab.id, message.keep ?? false);
  return message.on ? startFilm(await chrome.tabs.get(tab.id)) : endFilm(tab.id);
}

chrome.runtime.onMessage.addListener((message: Parameters<typeof answer>[0], sender, reply: (response: unknown) => void) => {
  if (!message?.type?.startsWith('anirun:')) return false;
  answer(message, sender).then(
    (value) => reply(value ?? null),
    () => reply(null),
  );
  return true;
});
