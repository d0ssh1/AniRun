/**
 * Метки опенинга и эндинга: чему из AniSkip можно верить.
 *
 * Базу заполняют зрители, и в ней попадается мусор: у первой серии Bocchi the Rock «эндинг»
 * стоит на 0:07, а «опенинг» – в самом конце. Поэтому метка проходит проверку на здравый смысл,
 * а та, что снята с видео другой длины, не берётся вовсе. Проверено на трёх десятках аниме:
 * у версий с разной длиной опенинг не совпал ни разу, и сдвиг на разницу длин тоже не помогает.
 */

export type Kind = 'op' | 'ed' | 'recap';

export interface Mark {
  kind: Kind;
  start: number;
  end: number;
  /** false – метка приблизительная: предлагаем кнопку, но сами не прыгаем. */
  sure: boolean;
  /** Поставил сам зритель. */
  own?: boolean;
}

/** Строка ответа AniSkip. */
export interface RawMark {
  interval: { startTime: number; endTime: number };
  skipType: string;
  episodeLength: number;
}

/** Серия в базе AniLiberty: там метки ставит сама команда озвучки. */
export interface LibertyEpisode {
  ordinal: number;
  duration: number;
  opening?: { start?: number | null; stop?: number | null } | null;
  ending?: { start?: number | null; stop?: number | null } | null;
}

/** В том же виде, что у AniSkip: дальше метки обеих баз проверяют друг друга. */
export function rawFromLiberty(episodes: LibertyEpisode[], episode: number): RawMark[] {
  const found = episodes.find(({ ordinal }) => ordinal === episode);
  if (!found) return [];
  const { duration, opening, ending } = found;
  const raw: RawMark[] = [];
  if (opening?.stop) raw.push({ interval: { startTime: opening.start ?? 0, endTime: opening.stop }, skipType: 'op', episodeLength: duration });
  // Конец эндинга не отмечен: после него может быть сцена, поэтому только кнопкой.
  if (ending?.start) raw.push({ interval: { startTime: ending.start, endTime: ending.stop ?? duration }, skipType: ending.stop ? 'ed' : 'mixed-ed', episodeLength: duration });
  return raw;
}

/** Расхождение длины, при котором это ещё та же версия серии, с. */
const SAME_CUT_S = 3;
/** Метки одной и той же версии ставят с точностью до пары секунд; дальше – кто-то ошибся. */
const AGREE_S = 6;

const KINDS: Record<string, { kind: Kind; mixed: boolean }> = {
  op: { kind: 'op', mixed: false },
  ed: { kind: 'ed', mixed: false },
  // Опенинг или эндинг поверх самой истории: пропустить само – значит съесть сцену.
  'mixed-op': { kind: 'op', mixed: true },
  'mixed-ed': { kind: 'ed', mixed: true },
  recap: { kind: 'recap', mixed: false },
};

const LENGTH: Record<Kind, [number, number]> = { op: [20, 200], ed: [20, 260], recap: [8, 360] };

function plausible(kind: Kind, start: number, end: number, duration: number): boolean {
  const [min, max] = LENGTH[kind];
  const length = end - start;
  if (!(start >= 0) || length < min || length > max) return false;
  if (kind === 'ed') return start > duration / 2;
  // У коротких серий опенинг занимает заметную часть, но начинается всё равно в первой половине.
  return start < duration / 2 && end < duration - 5;
}

/** Из всего, что ответила база, – не больше одной метки каждого вида. */
export function cleanMarks(raw: RawMark[], duration: number): Mark[] {
  const best = new Map<Kind, Mark & { rank: number }>();
  for (const item of raw) {
    const type = KINDS[item.skipType];
    if (!type) continue;
    const gap = item.episodeLength > 0 ? Math.abs(item.episodeLength - duration) : Infinity;
    if (gap > SAME_CUT_S) continue;
    const start = Math.max(0, item.interval.startTime);
    const end = Math.min(duration, item.interval.endTime);
    if (!plausible(type.kind, start, end, duration)) continue;
    const rank = gap + (type.mixed ? 5 : 0);
    const known = best.get(type.kind);
    // Зрители спорят, где опенинг: сами не прыгаем, только предлагаем.
    const agreed = !known || (known.sure || type.mixed ? Math.abs(known.start - start) <= AGREE_S : false);
    const sure = !type.mixed && agreed;
    if (known && known.rank <= rank) known.sure &&= agreed || type.mixed;
    else best.set(type.kind, { kind: type.kind, start, end, sure, rank });
  }
  return inOrder([...best.values()].map(({ rank: _rank, ...mark }) => mark));
}

/** Соседние серии, по которым можно узнать место эндинга: ближние первыми. */
export const NEAR = [1, -1, 2, -2, 3, -3];
/** Стольких согласных соседей достаточно, чтобы пропускать самим. */
const ENOUGH = 3;
const NEAR_AGREE_S = 3;

/** Эндинги соседей сошлись: спрашивать остальных незачем. */
export const settledBy = (endings: Mark[]): boolean => endings.length >= ENOUGH && agreeing(endings).length === endings.length;

/** Самая большая группа тех, что начинаются в одно и то же время. */
function agreeing(endings: Mark[]): Mark[] {
  let best: Mark[] = [];
  for (const { start } of endings) {
    const group = endings.filter((mark) => mark.start >= start && mark.start - start <= NEAR_AGREE_S);
    if (group.length > best.length) best = group;
  }
  return best;
}

/**
 * Эндинг не отметили, но у соседних серий он известен и почти всегда стоит на том же месте. Опенинг так не угадать: он гуляет.
 * На 3657 сериях AniLiberty: согласны трое и больше – промах раньше эндинга в 2% случаев, один или двое – в 13–28%.
 * Поэтому по одному-двум соседям только предлагаем кнопку.
 * @param endings эндинги соседних серий такой же длины, уже отсчитанные от конца этой.
 * @param doubt эндинга в этой серии может и не быть.
 */
export function endingLikeNear(endings: Mark[], doubt: boolean): Mark | null {
  const group = agreeing(endings);
  const [first] = group.sort((a, b) => b.start - a.start);
  if (!first) return null;
  // Соседи спорят – одному из них верить тоже нельзя.
  if (group.length < endings.length * 0.75) return null;
  // Из согласных берём самый поздний: лучше показать секунду титров, чем срезать сцену.
  return { kind: 'ed', start: first.start, end: first.end, sure: !doubt && group.length >= ENOUGH };
}

/** Эндинг соседней серии, пересчитанный от конца этой; null – его нет или версия другой длины. */
export function endingOf(raw: RawMark[], duration: number): Mark | null {
  const ending = cleanMarks(raw, duration).find((mark) => mark.kind === 'ed' && mark.sure);
  const length = raw.find((item) => item.skipType === 'ed' && Math.abs(item.episodeLength - duration) <= SAME_CUT_S)?.episodeLength;
  if (!ending || !length) return null;
  const shift = duration - length;
  return { ...ending, start: ending.start + shift, end: Math.min(duration, ending.end + shift) };
}

/** У этой серии команда озвучки отметила опенинг, а эндинг – нет: возможно, его там и не было. */
export function endingDoubted(episodes: LibertyEpisode[], episode: number): boolean {
  const own = episodes.find(({ ordinal }) => ordinal === episode);
  return Boolean(own?.opening?.stop) && !own?.ending?.start;
}

export function withEnding(marks: Mark[], ending: Mark | null): Mark[] {
  return !ending || marks.some((mark) => mark.kind === 'ed') ? marks : inOrder([...marks, ending]);
}

/** Правки зрителя: своя метка вместо чужой, null – метку убрали. */
export type Edits = Partial<Record<Kind, { start: number; end: number } | null>>;

export function withEdits(marks: Mark[], edits: Edits | undefined): Mark[] {
  if (!edits) return marks;
  const kept = marks.filter((mark) => !(mark.kind in edits));
  for (const [kind, own] of Object.entries(edits) as Array<[Kind, Edits[Kind]]>) {
    if (own) kept.push({ kind, start: own.start, end: own.end, sure: true, own: true });
  }
  return inOrder(kept);
}

function inOrder(marks: Mark[]): Mark[] {
  return marks.sort((a, b) => a.start - b.start);
}

export function markAt(marks: Mark[], time: number): Mark | null {
  // За секунду до конца пропускать уже нечего.
  return marks.find((mark) => time >= mark.start && time < mark.end - 1) ?? null;
}

/** Хвост после эндинга короче этого – не сцена после титров, а чёрный экран. */
export const TAIL_S = 15;

export function endsEpisode(mark: Mark, duration: number): boolean {
  return mark.kind === 'ed' && duration - mark.end < TAIL_S;
}
