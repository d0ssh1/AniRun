import type { Mark, RawMark } from './marks';

/** Страница просит фон спросить AniSkip: ответы кэшируются на всё расширение. */
export interface MarksRequest {
  type: 'anirun:marks';
  malId: number;
  episode: number;
  duration: number;
}
export type MarksResponse = { marks: RawMark[] } | { error: string };

/** Окошко спрашивает страницу, что сейчас идёт. */
export const STATUS_MESSAGE = 'anirun:status';
export interface Status {
  title: string;
  /** «Серия 2 из 12». */
  line: string;
  duration: number;
  marks: Mark[];
}
