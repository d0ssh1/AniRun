import type { PageInfo } from './episode';
import type { Mark, RawMark } from './marks';

/** Страница просит фон спросить базы меток: ответы кэшируются на всё расширение. */
export interface MarksRequest {
  type: 'anirun:marks';
  malId: number;
  /** Под какими названиями искать: русское и латиницей. */
  titles: string[];
  episode: number;
  duration: number;
}
/** later – одна из баз ещё не ответила: стоит спросить снова. */
export type MarksResponse = { marks: RawMark[]; later: boolean } | { error: string };

/** Эндинг в базах не нашёлся: где он у соседних серий. */
export interface EndingRequest extends Omit<MarksRequest, 'type'> {
  type: 'anirun:ending';
}
export interface EndingResponse {
  ending: Mark | null;
}

/** Что это за аниме: названия со страницы – в номер MyAnimeList. */
export interface FindRequest {
  type: 'anirun:find';
  titles: string[];
  season: number | null;
  episode: number | null;
}
export interface FoundAnime {
  malId: number;
  title: string;
  /** Название латиницей. */
  name: string;
  episodes: number;
  /** Название совпало уверенно; иначе метки только предлагаем. */
  sure: boolean;
}

/** Плеер часто стоит во фрейме с чужого сайта: о странице вокруг он спрашивает через фон. */
export type TopAsk =
  | { do: 'page' }
  /** Есть ли серия через step от этой. */
  | { do: 'look' | 'open'; episode: number; step: 1 | -1; by: 'number' | 'words' };
export interface TopRequest {
  type: 'anirun:top';
  ask: TopAsk;
}
export interface TopPage {
  info: PageInfo;
  host: string;
  /** Работаем ли на этом сайте. */
  on: boolean;
}

/** Переход к другой серии: новая страница узнаёт, что её открыли мы, и продолжает. */
export interface Pending {
  why: 'viewer' | 'marathon';
  full: boolean;
  /** Какую серию сменили и на какую: страница иногда показывает прежний номер. */
  from: number;
  to: number;
  at: number;
}
export type TabRequest =
  /** Клавишу нажали на странице, а плеер – во фрейме. */
  | GoNotice
  | { type: 'anirun:leaving'; pending: Omit<Pending, 'at'> }
  | { type: 'anirun:arrived'; keep?: boolean }
  /** Развернуть плеер на весь экран без нажатия: окном браузера. */
  | { type: 'anirun:film'; on: boolean };

export interface GoNotice {
  type: 'anirun:go';
  step: 1 | -1;
}

/** Фон – всем фреймам вкладки: ключ, по которому фреймы узнают настоящую просьбу развернуться. */
export interface FilmNotice {
  type: 'anirun:film-key';
  key: string | null;
}

/** Окошко спрашивает страницу, что сейчас идёт. */
export const STATUS_MESSAGE = 'anirun:status';
/** Ищем, базы ответили, не ответили, аниме не узнали. */
export type MarkSearch = 'looking' | 'done' | 'failed' | 'unknown';

export interface Status {
  title: string;
  /** «Серия 2 из 12». */
  line: string;
  duration: number;
  marks: Mark[];
  /** Почему меток может не быть. */
  search?: MarkSearch;
  /** Чужой сайт: можно включить или выключить на нём работу. */
  site?: { host: string; on: boolean };
}
