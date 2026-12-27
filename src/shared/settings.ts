import type { Edits, Kind } from './marks';

/** Как пропускать опенинг или эндинг: само, по кнопке или совсем не предлагать. */
export type SkipMode = 'auto' | 'button' | 'off';
/** Серию открыли снова: продолжить самим, спросить или начинать сначала. */
export type ResumeMode = 'auto' | 'ask' | 'off';
/** Сколько секунд заливается кнопка перед пропуском; 0 – пропускаем сразу. */
export const WAITS = [0, 2, 3, 5, 10] as const;
export type Wait = (typeof WAITS)[number];

export interface Settings {
  marathon: boolean;
  opening: SkipMode;
  ending: SkipMode;
  wait: Wait;
  /** Предлагать ли после пропуска вернуться. */
  undo: boolean;
  resume: ResumeMode;
  /** Где работать, если зритель решил сам: true – включить, false – не трогать. Остальное – по виду сайта. */
  sites: Record<string, boolean>;
}

export const DEFAULTS: Settings = { marathon: true, opening: 'auto', ending: 'auto', wait: 5, undo: true, resume: 'auto', sites: {} };

const KEY = 'settings';

/**
 * Раньше по умолчанию пропускала только кнопка, и это значение сохранялось вместе с остальными, даже если его не выбирали.
 * Такие настройки узнаются по полю offers: из них берём только марафон.
 */
export function complete(stored: unknown): Settings {
  const known = (stored ?? {}) as Partial<Settings> & { offers?: number };
  const marathon = known.marathon ?? DEFAULTS.marathon;
  if ('offers' in known) return { ...DEFAULTS, marathon };
  const one = <T>(value: T | undefined, allowed: readonly T[], otherwise: T): T => (value !== undefined && allowed.includes(value) ? value : otherwise);
  const modes = ['auto', 'button', 'off'] as const;
  return {
    marathon,
    opening: one(known.opening, modes, DEFAULTS.opening),
    ending: one(known.ending, modes, DEFAULTS.ending),
    wait: one(known.wait, WAITS, DEFAULTS.wait),
    undo: known.undo ?? DEFAULTS.undo,
    resume: one(known.resume, ['auto', 'ask', 'off'], DEFAULTS.resume),
    sites: known.sites ?? {},
  };
}

/**
 * Расширение обновили, а вкладку нет: в ней осталась прежняя копия, и любое обращение к chrome.* теперь падает.
 * Серию она доигрывает, но больше ничего не ищет и не записывает.
 */
export function alive(): boolean {
  return Boolean(chrome.runtime?.id);
}

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(KEY);
  return complete(stored[KEY]);
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  if (!alive()) return;
  await chrome.storage.local.set({ [KEY]: { ...(await loadSettings()), ...patch } });
}

export function onSettings(listener: (settings: Settings) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) listener(complete(changes[KEY].newValue));
  });
}

/* ---------------- память о сериале: докуда досмотрели и свои метки ---------------- */

export interface Seen {
  /** Где остановились. */
  time: number;
  duration: number;
  /** Серию уже досмотрели: повторный просмотр этого не отменяет. */
  done?: boolean;
}

export interface SeriesMemory {
  /** По id серии. */
  seen: Record<string, Seen>;
  edits: Record<string, Edits>;
  /** Что в этом аниме решили смотреть: само не пропускается, пока зритель снова не нажмёт «Пропустить». */
  watch: Partial<Record<Kind, true>>;
  /** Уже сказали, что меток нет: на каждой серии это был бы шум. */
  told?: true;
}

const memoryKey = (series: number | string): string => `series:${series}`;

export async function loadMemory(series: number | string): Promise<SeriesMemory> {
  const key = memoryKey(series);
  const stored = (await chrome.storage.local.get(key))[key] as Partial<SeriesMemory> | undefined;
  return { seen: stored?.seen ?? {}, edits: stored?.edits ?? {}, watch: stored?.watch ?? {}, ...(stored?.told ? { told: true } : {}) };
}

export async function saveMemory(series: number | string, memory: SeriesMemory): Promise<void> {
  if (!alive()) return;
  await chrome.storage.local.set({ [memoryKey(series)]: memory });
}

/** Когда зритель забыл все «Смотреть опенинг»: открытым сериям об этом тоже надо узнать. */
const FORGOTTEN = 'forgotten';

const chosen = ([key, memory]: [string, unknown]): boolean => key.startsWith('series:') && Object.keys((memory as Partial<SeriesMemory>).watch ?? {}).length > 0;

/** В скольких аниме решили смотреть опенинг или эндинг. */
export async function countWatched(): Promise<number> {
  return Object.entries(await chrome.storage.local.get(null)).filter(chosen).length;
}

export async function forgetWatched(): Promise<void> {
  const known = Object.entries(await chrome.storage.local.get(null)).filter(chosen);
  await chrome.storage.local.set({ ...Object.fromEntries(known.map(([key, memory]) => [key, { ...(memory as SeriesMemory), watch: {} }])), [FORGOTTEN]: Date.now() });
}

export function onForgotten(listener: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[FORGOTTEN]) listener();
  });
}

/** Сайт считает серию просмотренной за пять минут до конца; короткую – после 60%. */
export function isWatched(seen: Seen | undefined): boolean {
  if (!seen || !(seen.duration > 0)) return false;
  if (seen.done) return true;
  return seen.time >= (seen.duration < 600 ? seen.duration * 0.6 : seen.duration - 300);
}

/** Запомнить место. Закончили серию – в следующий раз она начнётся сначала. */
export function remember(known: Seen | undefined, time: number, duration: number, finished = false): Seen {
  const seen = { time: finished ? 0 : Math.round(time * 10) / 10, duration: Math.round(duration) };
  return finished || isWatched(known) || isWatched(seen) ? { ...seen, done: true } : seen;
}

/** С какой секунды продолжить; 0 – с начала. Первые секунды и чёрный экран в конце не в счёт. */
export function resumeAt(seen: Seen | undefined): number {
  return seen && seen.time >= 10 && seen.time < seen.duration - 20 ? seen.time : 0;
}
