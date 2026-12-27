/** Серии и озвучки: какую включить следующей. */

export interface Episode {
  id: number;
  /** Номер внутри сезона, бывает и дробным: 11.5. */
  number: number;
  /** «3 серия». */
  name: string;
  type: string;
}

export interface Translation {
  id: number;
  type: string;
  authors: string;
  quality: string;
  priority: number;
  duration: number;
  url: string;
}

/** Серии того же вида, что и текущая: трейлеры и спешлы в марафон не идут. */
export function sameKind(all: Array<Episode & { active: boolean }>, currentId: number): Episode[] {
  const type = all.find((episode) => episode.id === currentId)?.type;
  return all
    .filter((episode) => episode.id === currentId || (episode.active && episode.type === type))
    .sort((a, b) => a.number - b.number)
    .map(({ active: _active, ...episode }) => episode);
}

/** «AniLibria (BD)», «AniLibria [10bit]» и «AniLibria» – одна команда. */
export function team(authors: string): string {
  return authors
    .replace(/[([][^)\]]*[)\]]/g, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Та же команда, что и сейчас; нет её – лучшая из того же вида; нет и такого – null. */
export function pickTranslation(list: Translation[], current: Pick<Translation, 'type' | 'authors' | 'quality'>): { translation: Translation; same: boolean } | null {
  const fit = list
    .filter((item) => item.type === current.type)
    .sort((a, b) => Number(b.quality === current.quality) - Number(a.quality === current.quality) || b.priority - a.priority);
  const same = fit.find((item) => team(item.authors) === team(current.authors));
  if (same) return { translation: same, same: true };
  const best = [...fit].sort((a, b) => b.priority - a.priority)[0];
  return best ? { translation: best, same: false } : null;
}

export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const tail = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${tail}` : `${minutes}:${tail}`;
}

/** «3 ч 47 мин»; дольше суток минуты ни к чему. */
export function span(seconds: number): string {
  const total = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(total / 60);
  const minutes = hours < 24 ? total % 60 : 0;
  return [hours ? `${hours} ч` : '', minutes ? `${minutes} мин` : ''].filter(Boolean).join(' ');
}

/** «1 серия», «2 серии», «5 серий». */
export function count(value: number): string {
  const tens = value % 100;
  const ones = value % 10;
  const word = tens > 10 && tens < 20 ? 'серий' : ones === 1 ? 'серия' : ones > 1 && ones < 5 ? 'серии' : 'серий';
  return `${value} ${word}`;
}
