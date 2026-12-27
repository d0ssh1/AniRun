/**
 * Anime 365: что сейчас открыто, какие есть серии и как перевести страницу на другую.
 *
 * Всё, что знает о сайте расширение, – в этом файле. Для другого сайта понадобится
 * такой же набор функций, остальной код о сайте не знает.
 */
import { sameKind, type Episode, type Translation } from '../shared/episodes';

export interface Series {
  id: number;
  malId: number;
  title: string;
  /** Все известные названия: по ним ищутся метки. */
  names: string[];
  episodes: Episode[];
}

interface ApiEpisode {
  id: number;
  episodeInt: number | string;
  episodeFull: string;
  episodeType: string;
  isActive: number;
  seriesId: number;
  translations?: ApiTranslation[];
}
interface ApiTranslation {
  id: number;
  type: string;
  authorsSummary: string;
  qualityType: string;
  priority: number;
  isActive: number;
  duration: number | string;
  url: string;
}

async function api<T>(path: string): Promise<T> {
  const response = await fetch(`/api/${path}`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return ((await response.json()) as { data: T }).data;
}

/** Фрейм плеера на странице серии. */
export function playerFrame(): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>('iframe#videoFrame[src*="/translations/embed/"]');
}

/** id серии и сериала – из адреса, id озвучки – из фрейма: адрес бывает и без неё. */
export function here(): { seriesId: number; episodeId: number; translationId: number } | null {
  const path = /^\/catalog\/[^/]*?-(\d+)\/[^/]*?-(\d+)(?:\/|$)/.exec(location.pathname);
  const embed = /\/translations\/embed\/(\d+)/.exec(playerFrame()?.src ?? '');
  if (!path || !embed) return null;
  return { seriesId: Number(path[1]), episodeId: Number(path[2]), translationId: Number(embed[1]) };
}

export async function loadSeries(id: number, currentEpisode: number): Promise<Series> {
  const data = await api<{ myAnimeListId: number; titles?: { ru?: string; romaji?: string }; title: string; episodes: ApiEpisode[] }>(`series/${id}`);
  const all = (data.episodes ?? []).map((episode) => ({
    id: episode.id,
    number: Number(episode.episodeInt),
    name: episode.episodeFull,
    type: episode.episodeType,
    active: episode.isActive === 1,
  }));
  return { id, malId: data.myAnimeListId || 0, title: data.titles?.ru || data.titles?.romaji || data.title, names: [data.titles?.ru, data.titles?.romaji].filter((name): name is string => Boolean(name)), episodes: sameKind(all, currentEpisode) };
}

export async function loadTranslations(episodeId: number): Promise<Translation[]> {
  const data = await api<ApiEpisode>(`episodes/${episodeId}`);
  return (data.translations ?? [])
    .filter((item) => item.isActive === 1)
    .map((item) => ({
      id: item.id,
      type: item.type,
      authors: item.authorsSummary ?? '',
      quality: item.qualityType,
      priority: item.priority,
      duration: Number(item.duration) || 0,
      url: item.url,
    }));
}

export function embedUrl(translation: Translation): string {
  return `${location.origin}/translations/embed/${translation.id}`;
}

/** Части страницы, которые относятся к серии; комментарии и моменты держат свои скрипты, их не трогаем. */
const PARTS = ['.m-translation-view-title', '.m-select-sibling-episode', '.m-select-translation-list', '.m-translation-view-download', 'h1'];

/** Адрес, заголовок и ссылки – от новой серии: обновление страницы и закладка попадут куда надо. */
export async function turnPage(translation: Translation): Promise<void> {
  const url = new URL(new URL(translation.url).pathname, location.origin).href;
  history.replaceState(null, '', url);
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return;
  const page = new DOMParser().parseFromString(await response.text(), 'text/html');
  // Пока грузилось, могли переключить ещё раз.
  if (location.href !== url) return;
  document.title = page.title;
  for (const selector of PARTS) {
    const fresh = page.querySelectorAll(selector);
    document.querySelectorAll(selector).forEach((part, index) => {
      const next = fresh[index];
      if (next) part.replaceChildren(...Array.from(next.childNodes, (node) => document.importNode(node, true)));
    });
  }
}
