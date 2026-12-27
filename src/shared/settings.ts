import type { Edits, Kind } from './marks';

/** Как пропускать опенинг или эндинг: само или по кнопке. */
export type SkipMode = 'auto' | 'button';

export interface Settings {
  marathon: boolean;
  opening: SkipMode;
  ending: SkipMode;
  /** Где работать, если зритель решил сам: true – включить, false – не трогать. Остальное – по виду сайта. */
  sites: Record<string, boolean>;
}

export const DEFAULTS: Settings = { marathon: true, opening: 'auto', ending: 'auto', sites: {} };

const KEY = 'settings';

/**
 * Раньше по умолчанию пропускала только кнопка, и это значение сохранялось вместе с остальными, даже если его не выбирали.
 * Такие настройки узнаются по полю offers: из них берём только марафон.
 */
export function complete(stored: unknown): Settings {
  const known = (stored ?? {}) as Partial<Settings> & { offers?: number };
  const marathon = known.marathon ?? DEFAULTS.marathon;
  if ('offers' in known) return { ...DEFAULTS, marathon };
  const mode = (value: SkipMode | undefined): SkipMode => (value === undefined || value === 'auto' ? 'auto' : 'button');
  return { marathon, opening: mode(known.opening), ending: mode(known.ending), sites: known.sites ?? {} };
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
