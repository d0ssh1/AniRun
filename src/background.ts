import { bare, pickAnime, type CatalogAnime } from './shared/catalog';
import { endingDoubted, endingLikeNear, endingOf, NEAR, rawFromLiberty, settledBy, type LibertyEpisode, type Mark, type RawMark } from './shared/marks';
import type { EndingRequest, EndingResponse, FilmNotice, FindRequest, FoundAnime, MarksRequest, MarksResponse, Pending, TabRequest, TopRequest } from './shared/messages';

const API = 'https://api.aniskip.com/v2/skip-times';
const TYPES = ['op', 'ed', 'mixed-op', 'mixed-ed', 'recap'];
const HOUR = 3600_000;
/** Нашлось – помним неделю; пусто – спросим снова через несколько часов: метки добавляют в день выхода. */
const KEEP = { found: 7 * 24 * HOUR, empty: 6 * HOUR };

interface Cached {
  at: number;
  marks: RawMark[];
}

/** Базы просят не частить: ждём, сколько сказали, иначе вся серия осталась бы без меток. */
async function request(url: string, init: RequestInit = {}): Promise<Response> {
  for (let tries = 0; ; tries += 1) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000), credentials: 'omit' });
    if (response.status !== 429 || tries === 3) return response;
    const pause = Number(response.headers.get('retry-after')) || 2;
    await new Promise((resolve) => setTimeout(resolve, Math.min(pause, 25) * 1000 + 500));
  }
}

async function ask(malId: number, episode: number, length: number): Promise<RawMark[]> {
  const query = [...TYPES.map((type) => `types[]=${type}`), `episodeLength=${length}`].join('&');
  const response = await request(`${API}/${malId}/${episode}?${query}`);
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`AniSkip: ${response.status}`);
  const body = (await response.json()) as { found?: boolean; results?: RawMark[] };
  return body.found ? (body.results ?? []) : [];
}

/* ---------------------------------- AniLiberty ---------------------------------- */

const LIBERTY = 'https://aniliberty.top/api/v1';

async function json<T>(url: string): Promise<T> {
  const response = await request(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

interface Release {
  id: number;
  mal?: { id?: number } | null;
  shikimori?: { id?: number } | null;
}

/** Серии аниме, которые озвучили в AniLiberty: у каждой записаны длина, опенинг и эндинг. */
async function libertyEpisodes(malId: number, titles: string[], episode: number): Promise<LibertyEpisode[]> {
  const key = `liberty:${malId}`;
  const cached = (await chrome.storage.local.get(key))[key] as { at: number; episodes: LibertyEpisode[] } | undefined;
  const complete = cached?.episodes.some(({ ordinal }) => ordinal === episode);
  if (cached && Date.now() - cached.at < (complete ? KEEP.found : KEEP.empty)) return cached.episodes;
  let release: Release | undefined;
  for (const title of [...new Set(titles.map(bare))].filter((name) => name.length > 1).slice(0, 2)) {
    // Номер на MyAnimeList у них свой, поэтому сезоны не перепутать.
    release = (await json<Release[]>(`${LIBERTY}/app/search/releases?${new URLSearchParams({ query: title })}`)).find(({ mal, shikimori }) => mal?.id === malId || shikimori?.id === malId);
    if (release) break;
  }
  const full = release ? (await json<{ episodes?: LibertyEpisode[] }>(`${LIBERTY}/anime/releases/${release.id}`)).episodes : [];
  const episodes = (full ?? []).map(({ ordinal, duration, opening, ending }) => ({ ordinal, duration, opening, ending }));
  await chrome.storage.local.set({ [key]: { at: Date.now(), episodes } });
  return episodes;
}

/* ------------------------------------ метки ------------------------------------ */

/** Одна база отвечает сразу, другая просит подождать: больше этого серию без меток не держим. */
const PATIENCE_MS = 5000;

async function marks({ malId, titles, episode, duration }: MarksRequest): Promise<MarksResponse> {
  const key = `marks:${malId}:${episode}:${Math.round(duration)}`;
  const cached = (await chrome.storage.local.get(key))[key] as Cached | undefined;
  if (cached && Date.now() - cached.at < (cached.marks.length ? KEEP.found : KEEP.empty)) return { marks: cached.marks, later: false };
  // По точной длине база отдаёт метки этой версии, с нулём – самые популярные. Нужны оба ответа.
  const bases = [
    Promise.all([ask(malId, episode, duration), ask(malId, episode, 0)]).then((answers) => answers.flat()),
    libertyEpisodes(malId, titles, episode).then((episodes) => rawFromLiberty(episodes, episode)),
  ];
  const ready: RawMark[] = [];
  let answered = 0;
  const all = Promise.allSettled(bases.map((base) => base.then((marks) => {
    ready.push(...marks);
    answered += 1;
  }))).then(async () => {
    if (answered === bases.length) await chrome.storage.local.set({ [key]: { at: Date.now(), marks: ready } satisfies Cached });
  });
  await Promise.race([all, new Promise((resolve) => setTimeout(resolve, PATIENCE_MS))]);
  // Одна из баз не ответила – отдаём, что есть, и ничего не запоминаем: к следующему вопросу она может и ответить.
  return { marks: [...ready], later: answered < bases.length };
}

/** Эндинг по соседним сериям: сначала вся серия из AniLiberty одним ответом, потом AniSkip, пока трое не сойдутся. */
async function ending({ malId, titles, episode, duration }: EndingRequest): Promise<EndingResponse> {
  const key = `ending:${malId}:${episode}:${Math.round(duration)}`;
  const cached = (await chrome.storage.local.get(key))[key] as { at: number; ending: Mark | null } | undefined;
  if (cached && Date.now() - cached.at < (cached.ending ? KEEP.found : KEEP.empty)) return { ending: cached.ending };
  let failed = false;
  const liberty = await libertyEpisodes(malId, titles, episode).catch((): LibertyEpisode[] => {
    failed = true;
    return [];
  });
  const found = new Map<number, Mark>();
  const near = NEAR.map((shift) => episode + shift).filter((number) => number > 0);
  const add = (number: number, raw: RawMark[]): void => {
    const mark = endingOf(raw, duration);
    if (mark) found.set(number, mark);
  };
  for (const number of near) add(number, rawFromLiberty(liberty, number));
  for (const number of near) {
    if (found.has(number) || settledBy([...found.values()])) continue;
    add(number, await ask(malId, number, duration).catch((): RawMark[] => {
      failed = true;
      return [];
    }));
  }
  const mark = endingLikeNear([...found.values()], endingDoubted(liberty, episode));
  if (!failed) await chrome.storage.local.set({ [key]: { at: Date.now(), ending: mark } });
  return { ending: mark };
}

/* ------------------------------ какое это аниме ------------------------------ */

const CATALOG = 'https://shikimori.io/api/graphql';
const QUERY = 'query($search: String!) { animes(search: $search, limit: 30) { malId name russian english synonyms kind episodes } }';

async function search(title: string): Promise<CatalogAnime[]> {
  const response = await request(CATALOG, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: QUERY, variables: { search: title } }) });
  if (!response.ok) throw new Error(`Shikimori: ${response.status}`);
  const { data } = (await response.json()) as { data?: { animes: Array<Omit<CatalogAnime, 'id'> & { malId: string | null }> } };
  if (!data) throw new Error('Shikimori: нет ответа');
  return data.animes.filter(({ malId, kind }) => malId && !/^(?:music|pv|cm)$/.test(kind ?? '')).map(({ malId, ...anime }) => ({ ...anime, id: Number(malId) }));
}

async function find({ titles, season, episode }: FindRequest): Promise<FoundAnime | null> {
  const key = `titles:${JSON.stringify([titles, season])}`;
  const cached = (await chrome.storage.local.get(key))[key] as { at: number; list: CatalogAnime[] } | undefined;
  let list = cached && Date.now() - cached.at < (cached.list.length ? 4 * KEEP.found : KEEP.empty) ? cached.list : null;
  if (!list) {
    list = [];
    for (const title of [...new Set(titles.map(bare))].filter((name) => name.length > 1 && !/^[\da-f\s-]{24,}$/i.test(name)).slice(0, 3)) {
      list.push(...(await search(title)));
      if (pickAnime(list, titles, season, episode)?.sure) break;
    }
    await chrome.storage.local.set({ [key]: { at: Date.now(), list } });
  }
  const picked = pickAnime(list, titles, season, episode);
  return picked && { malId: picked.anime.id, title: picked.anime.russian || picked.anime.name, name: picked.anime.name, episodes: picked.anime.episodes ?? 0, sure: picked.sure };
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

async function answer(message: MarksRequest | EndingRequest | FindRequest | TopRequest | TabRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
  if (message.type === 'anirun:marks') return marks(message).catch((error: unknown): MarksResponse => ({ error: String(error) }));
  if (message.type === 'anirun:ending') return ending(message).catch((): EndingResponse => ({ ending: null }));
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
