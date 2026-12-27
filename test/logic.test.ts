import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanMarks, endingDoubted, endingLikeNear, endingOf, settledBy, rawFromLiberty, endsEpisode, markAt, withEdits, type Mark, type RawMark } from '../src/shared/marks';
import { joinMarks, marksFrom, spansInJson, spansInLine, spansInScript } from '../src/shared/own-marks';
import { count, pickTranslation, sameKind, span, team, type Translation } from '../src/shared/episodes';
import { bare, pickAnime, type CatalogAnime } from '../src/shared/catalog';
import { Skipper } from '../src/player/skipper';
import type { Overlay } from '../src/player/overlay';
import type { SkipMode } from '../src/shared/settings';
import { siteOn } from '../src/any/sites';
import { neighbour } from '../src/any/steps';
import { complete, isWatched, remember, resumeAt } from '../src/shared/settings';

Object.assign(globalThis, { window: globalThis });
const raw = (skipType: string, startTime: number, endTime: number, episodeLength: number): RawMark => ({ skipType, interval: { startTime, endTime }, episodeLength });
const D = 1421.087;

test('обычная серия: обе метки верные', () => {
  const marks = cleanMarks([raw('op', 33, 124.249, 1420.044), raw('ed', 1324, 1417, 1421)], D);
  assert.deepEqual(marks.map((m) => [m.kind, m.start, m.sure]), [['op', 33, true], ['ed', 1324, true]]);
  assert.equal(endsEpisode(marks[1]!, D), true);
});

test('Bocchi, серия 1: эндинг в начале и опенинг в конце отброшены', () => {
  const marks = cleanMarks([raw('op', 1403.05, 1433, 1433.5574), raw('ed', 7.193, 97.193, 1419.9)], D);
  assert.deepEqual(marks, []);
});

test('метка с другой версии видео не берётся: опенинг там в другом месте', () => {
  assert.deepEqual(cleanMarks([raw('op', 115.96, 205.96, 1460)], D), []);
  assert.deepEqual(cleanMarks([raw('op', 100, 190, 1560)], D), []);
});

test('Bocchi, серия 1: настоящий опенинг знает AniLiberty', () => {
  const skip = [raw('op', 1403.05, 1433, 1433.5574), raw('op', 115.96, 205.96, 1460), raw('ed', 7.193, 97.193, 1419.9)];
  const liberty = rawFromLiberty([{ ordinal: 1, duration: 1421, opening: { start: 174, stop: 263 }, ending: { start: null, stop: null } }], 1);
  assert.deepEqual(cleanMarks([...skip, ...liberty], 1421.086), [{ kind: 'op', start: 174, end: 263, sure: true }]);
  assert.deepEqual(rawFromLiberty([{ ordinal: 1, duration: 1421 }], 2), []);
});

test('зрители спорят, где опенинг, – сам не пропускается', () => {
  const [mark] = cleanMarks([raw('op', 60.694, 150.694, 1420), raw('op', 112.448, 201.448, 1419.9)], 1420);
  assert.deepEqual([mark?.start, mark?.sure], [60.694, false]);
  const [same] = cleanMarks([raw('op', 60.694, 150.694, 1420), raw('op', 62, 151, 1419.9)], 1420);
  assert.equal(same?.sure, true);
});

const spans = (list: ReturnType<typeof marksFrom>) => list.map((m) => [m.kind, m.start, m.end]);

test('метки Kodik: строка из его страницы', () => {
  const page = (line: string) => marksFrom(spansInScript(`playerSettings.skipButton = parseSkipButton("${line}", "anime");`), 1540);
  assert.deepEqual(spans(page('01:20-02:51,22:23-25:40')), [['op', 80, 171], ['ed', 1343, 1540]]);
  assert.deepEqual(spans(page('00-00:35,01:35-03:14')), [['op', 95, 194]], 'заставка перед опенингом – не опенинг');
  assert.deepEqual(page(''), []);
});

test('метки плеера в ответе его сервера', () => {
  assert.deepEqual(spans(marksFrom(spansInJson({ sources: [{ file: 'a' }], intro: { start: 319, end: 413 }, outro: { start: 1305, end: 1392 } }), 1564)), [['op', 319, 413], ['ed', 1305, 1392]]);
  assert.deepEqual(spans(marksFrom(spansInJson({ ordinal: 54, opening: { stop: 125, start: 15 }, ending: { stop: 1460, start: 1390 } }), 1500)), [['op', 15, 125], ['ed', 1390, 1460]]);
  assert.deepEqual(marksFrom(spansInJson({ intro: { start: 0, end: 0 }, outro: { start: 0, end: 0 } }), 1564), [], 'нули – значит, не отмечено');
  assert.deepEqual(marksFrom(spansInJson({ intro: { start: 10, end: 100 }, outro: { start: 2300, end: 2390 } }), 1400).map((m) => m.kind), ['op'], 'конец за концом видео');
  assert.deepEqual(marksFrom(spansInJson({ opening: 'Ado – Odo', ending: { name: 'x' } }), 1400), []);
});

test('метки плеера главнее базы, пробелы закрывает база', () => {
  const own = marksFrom(spansInLine('01:20-02:51'), D);
  const base = cleanMarks([raw('op', 33, 124, 1421), raw('ed', 1324, 1417, 1421)], D);
  assert.deepEqual(joinMarks(own, base).map((m) => [m.kind, m.start]), [['op', 80], ['ed', 1324]]);
});

test('Frieren, серия 1: mixed-op своей длины не срабатывает сам', () => {
  const [mark] = cleanMarks([raw('op', 3.2, 93.2, 1559.949), raw('mixed-op', 58.713, 148.713, 1470)], 1470);
  assert.equal(mark?.start, 58.713);
  assert.equal(mark?.sure, false);
});

test('сцена после титров не теряется', () => {
  const [mark] = cleanMarks([raw('ed', 1200, 1290, 1421)], D);
  assert.equal(endsEpisode(mark!, D), false);
});

const near = (...starts: number[]) => starts.map((start) => ({ kind: 'ed' as const, start, end: start + 90, sure: true }));

test('эндинг не отмечен: берём с соседних серий, только если они согласны', () => {
  assert.deepEqual(endingLikeNear(near(1324, 1325, 1323), false), { kind: 'ed', start: 1325, end: 1415, sure: true }, 'трое согласны – пропускаем сами, с самого позднего начала');
  assert.equal(endingLikeNear(near(1324), false)?.sure, false, 'один сосед – только кнопка');
  assert.equal(endingLikeNear(near(1324, 1325), false)?.sure, false);
  assert.equal(endingLikeNear(near(1324, 1324, 1324), true)?.sure, false, 'эндинга могло и не быть');
  assert.equal(endingLikeNear(near(1324, 1200), false), null, 'спорят');
  assert.equal(endingLikeNear(near(1324, 1324, 1324, 1200), false)?.start, 1324, 'один из четырёх выбивается');
  assert.equal(endingLikeNear([], false), null);
  assert.equal(settledBy(near(1324, 1325, 1323)), true);
  assert.equal(settledBy(near(1324, 1325, 1200)), false);
});

test('эндинг соседа считается от конца, версия другой длины не берётся', () => {
  const next = [raw('ed', 1324, 1417, 1423)];
  assert.equal(Math.round(endingOf(next, 1421)?.start ?? 0), 1322);
  assert.equal(endingOf(next, 1500), null);
  assert.equal(endingOf([raw('mixed-ed', 1324, 1417, 1421)], 1421), null);
});

test('Bocchi, серия 1: команда озвучки отметила опенинг, а эндинг нет – сомневаемся', () => {
  const liberty = [{ ordinal: 1, duration: 1421, opening: { start: 174, stop: 263 }, ending: { start: null, stop: null } }, { ordinal: 2, duration: 1421 }];
  assert.equal(endingDoubted(liberty, 1), true);
  assert.equal(endingDoubted(liberty, 2), false);
  assert.equal(endingDoubted([], 1), false);
});

test('правки зрителя сильнее базы', () => {
  const marks = cleanMarks([raw('op', 33, 124, 1421), raw('ed', 1324, 1417, 1421)], D);
  const edited = withEdits(marks, { op: { start: 40, end: 130 }, ed: null });
  assert.deepEqual(edited, [{ kind: 'op', start: 40, end: 130, sure: true, own: true }]);
});

test('поиск метки по времени', () => {
  const marks = cleanMarks([raw('op', 33, 124, 1421)], D);
  assert.equal(markAt(marks, 32.9), null);
  assert.equal(markAt(marks, 33)?.kind, 'op');
  assert.equal(markAt(marks, 123.5), null);
});

const voice = (id: number, authors: string, quality: string, priority: number, type = 'voiceRu'): Translation => ({ id, authors, quality, priority, type, duration: D, url: '' });

test('озвучка: та же команда, иначе лучшая того же вида', () => {
  const list = [voice(1, 'Crunchyroll [10bit]', 'bd', 999, 'subRu'), voice(2, 'AniDUB (BD)', 'bd', 50), voice(3, 'AniLibria', 'tv', 90), voice(4, 'AniLibria', 'bd', 80)];
  assert.deepEqual(pickTranslation(list, { type: 'voiceRu', authors: 'AniLibria (BD)', quality: 'bd' }), { translation: list[3], same: true });
  assert.deepEqual(pickTranslation(list, { type: 'voiceRu', authors: 'AnimeVost', quality: 'tv' }), { translation: list[2], same: false });
  assert.equal(pickTranslation(list, { type: 'raw', authors: 'AniLibria', quality: 'bd' }), null);
  assert.equal(team('AniLibria (BD)'), team('anilibria'));
});

test('в марафон идут только серии, по номеру', () => {
  const episode = (id: number, number: number, type = 'tv', active = true) => ({ id, number, type, active, name: `${number} серия` });
  const list = sameKind([episode(1, 1, 'preview'), episode(4, 12), episode(2, 1), episode(5, 11.5), episode(6, 13, 'tv', false)], 2);
  assert.deepEqual(list.map((e) => e.number), [1, 11.5, 12]);
});

test('подписи', () => {
  assert.deepEqual([1, 2, 5, 11, 21, 104].map(count), ['1 серия', '2 серии', '5 серий', '11 серий', '21 серия', '104 серии']);
  assert.equal(span(13620), '3 ч 47 мин');
  assert.equal(span(3600), '1 ч');
  assert.equal(span(240 * 3600 + 1200), '240 ч');
});

test('место в серии: закрыли посередине – продолжаем оттуда же', () => {
  const seen = remember(undefined, 702.34, D);
  assert.equal(resumeAt(seen), 702.3);
  assert.equal(isWatched(seen), false);
});

test('закрыли за три минуты до конца: серия просмотрена, но место помним', () => {
  const seen = remember(undefined, 1240, D);
  assert.equal(isWatched(seen), true);
  assert.equal(resumeAt(seen), 1240);
});

test('закончили серию – откроется сначала; повторный просмотр помнит место и отметку', () => {
  const done = remember(undefined, 1330, D, true);
  assert.equal(resumeAt(done), 0);
  const again = remember(done, 400, D);
  assert.equal(resumeAt(again), 400);
  assert.equal(isWatched(again), true);
});

test('первые секунды и самый конец не в счёт', () => {
  assert.equal(resumeAt(remember(undefined, 7, D)), 0);
  assert.equal(resumeAt(remember(undefined, D - 5, D)), 0);
  assert.equal(resumeAt(undefined), 0);
});

test('настройки прежней версии: пропуск включается, марафон остаётся как был', () => {
  assert.deepEqual(complete({ marathon: false, opening: 'button', ending: 'button', offers: 2 }), { marathon: false, opening: 'auto', ending: 'auto', wait: 5, undo: true, resume: 'auto', sites: {} });
  assert.deepEqual(complete({ marathon: true, opening: 'button', ending: 'auto' }), { marathon: true, opening: 'button', ending: 'auto', wait: 5, undo: true, resume: 'auto', sites: {} });
  assert.deepEqual(complete(undefined), { marathon: true, opening: 'auto', ending: 'auto', wait: 5, undo: true, resume: 'auto', sites: {} });
  const chosen = { marathon: true, opening: 'off', ending: 'button', wait: 0, undo: false, resume: 'ask', sites: { 'a.b': true } };
  assert.deepEqual(complete(chosen), chosen);
  assert.deepEqual(complete({ opening: 'x', wait: 7, resume: 'button' }), complete(undefined), 'незнакомое – как по умолчанию');
});

const FRIEREN: CatalogAnime[] = [
  { id: 52991, name: 'Sousou no Frieren', russian: 'Провожающая в последний путь Фрирен', kind: 'tv', episodes: 28 },
  { id: 59978, name: 'Sousou no Frieren 2nd Season', russian: 'Провожающая в последний путь Фрирен 2', kind: 'tv', episodes: 10 },
  { id: 56885, name: 'Sousou no Frieren: ●● no Mahou', russian: 'Провожающая в последний путь Фрирен: Магия', kind: 'ona', episodes: 12 },
];

test('аниме по названию: без сезона – первый, со вторым – второй', () => {
  assert.deepEqual([pickAnime(FRIEREN, ['Провожающая в последний путь Фрирен'], null, 5)?.anime.id, pickAnime(FRIEREN, ['Sousou no Frieren'], 2, 5)?.anime.id], [52991, 59978]);
  assert.equal(pickAnime(FRIEREN, ['Провожающая в последний путь Фрирен'], null, 5)?.sure, true);
  assert.equal(pickAnime(FRIEREN, ['Sousou no Frieren 2nd Season'], null, 5)?.anime.id, 59978);
});

test('чужое название не подгоняется под похожее', () => {
  assert.equal(pickAnime(FRIEREN, ['Новости города за вторник'], null, 1), null);
  assert.equal(pickAnime(FRIEREN, ['Sousou no Frieren'], 3, 1), null);
  assert.equal(pickAnime([], ['Sousou no Frieren'], null, 1), null);
  assert.equal(pickAnime(FRIEREN, ['Sousou no Frieren'], 2, 40)?.sure ?? false, false);
});

test('в поиск уходит название без сезона', () => {
  assert.equal(bare('Sousou no Frieren 2nd Season'), 'Sousou no Frieren');
  assert.equal(bare('Mob Psycho 100'), 'Mob Psycho 100');
});

test('сами включаемся только на сайтах с аниме, выбор зрителя важнее', () => {
  const settings = complete({});
  const on = (host: string, words = '', sites = {}): boolean => siteOn({ ...settings, sites }, host, words);
  assert.deepEqual([on('animego.org'), on('jut.su'), on('kino.example', 'Фрирен – смотреть аниме онлайн'), on('kino.example', 'Сериал'), on('bank.example')], [true, true, true, false, false]);
  assert.deepEqual([on('youtube.com', 'anime'), on('youtube.com', '', { 'youtube.com': true }), on('netflix.com', 'anime', { 'netflix.com': true }), on('animego.org', '', { 'animego.org': false })], [false, true, false, false]);
});

test('соседняя серия: половинчатая раньше целой, через пропуск не прыгаем', () => {
  assert.equal(neighbour([10, 11, 11.5, 12], 11, 1), 11.5);
  assert.equal(neighbour([10, 11, 13], 11, 1), null);
  assert.equal(neighbour([12, 11, 10], 11, -1), 10);
});

test('ответ, где лежат и другие серии: берём верхние метки, из списка не гадаем', () => {
  const others = [{ opening: { start: 45, stop: 126 } }, { opening: { start: 200, stop: 290 } }];
  assert.deepEqual(spansInJson({ ordinal: 54, opening: { start: 15, stop: 125 }, release: { episodes: others } }), [{ kind: 'op', start: 15, end: 125 }]);
  assert.deepEqual(spansInJson({ episodes: others }), []);
});

test('английские названия и синонимы: на западных сайтах ромадзи нет', () => {
  const list: CatalogAnime[] = [
    { id: 58059, name: 'Tsue to Tsurugi no Wistoria', russian: 'Вистория: Жезл и меч', english: 'Wistoria: Wand and Sword', synonyms: ["Wistoria's Wand and Sword"], kind: 'tv', episodes: 12 },
    { id: 63857, name: 'Tsue to Tsurugi no Wistoria Recap', english: 'Wistoria: Wand and Sword Recap', synonyms: ['Wistoria: Wand and Sword Season 2 Episode 0'], kind: 'tv_special', episodes: 1 },
    { id: 59983, name: 'Tsue to Tsurugi no Wistoria Season 2', english: 'Wistoria: Wand and Sword Season 2', synonyms: [], kind: 'tv', episodes: 12 },
  ];
  assert.deepEqual([pickAnime(list, ['Wistoria: Wand and Sword'], 2, 11)?.anime.id, pickAnime(list, ['Wistoria: Wand and Sword'], null, 1)?.anime.id], [59983, 58059]);
  assert.equal(pickAnime(list, ['Wistoria: Wand and Sword'], 2, 11)?.sure, true);
});

/* Пропуск без плеера: видео и кнопки понарошку. */
type Shown = { offer: string; note: string };
function skipping(settings: Partial<{ wait: number; undo: boolean; opening: string; ending: string; next: { auto: boolean } | null }>, marks: Mark[]) {
  const shown: Shown = { offer: '', note: '' };
  const went: string[] = [];
  const video = { currentTime: 0, paused: false, ended: false } as HTMLVideoElement;
  let press = (): void => undefined;
  const overlay = {
    panelOpen: false,
    offer: (_key: string, label: string, run: () => void) => ((shown.offer = label), (press = run)),
    dropButton: () => (shown.offer = ''),
    undo: (label: string) => (shown.note = label),
    fill: () => undefined,
  };
  const { next } = settings;
  const skipper = new Skipper({
    video,
    overlay: overlay as unknown as Overlay,
    duration: 1420,
    ready: true,
    wait: settings.wait ?? 5,
    undo: settings.undo ?? true,
    modeOf: (kind) => ((kind === 'op' ? settings.opening : settings.ending) ?? 'auto') as SkipMode,
    remind: () => undefined,
    next: () => (next ? { auto: next.auto, open: (why) => void went.push(why) } : null),
  });
  skipper.setMarks(marks);
  const at = (time: number): void => {
    video.currentTime = time;
    skipper.tick();
  };
  return { shown, went, video, at, press: () => press(), stop: () => skipper.cancel() };
}
const OP: Mark = { kind: 'op', start: 60, end: 150, sure: true };
const ED: Mark = { kind: 'ed', start: 1320, end: 1412, sure: true };

test('пропуск сразу: без кнопки и ожидания', () => {
  const s = skipping({ wait: 0 }, [OP]);
  s.at(59);
  s.at(60);
  assert.deepEqual([s.video.currentTime, s.shown], [150, { offer: '', note: 'Вернуть опенинг' }]);
  const quiet = skipping({ wait: 0, undo: false }, [OP]);
  quiet.at(60);
  assert.deepEqual([quiet.video.currentTime, quiet.shown.note], [150, ''], 'кнопку «Вернуть» выключили');
});

test('«не предлагать»: ни кнопки, ни пропуска', () => {
  const s = skipping({ opening: 'off', wait: 0 }, [OP]);
  s.at(70);
  assert.deepEqual([s.video.currentTime, s.shown.offer], [70, '']);
});

test('эндинг: следующая серия, а если её нет – прокрутить титры', () => {
  const on = skipping({ wait: 0, next: { auto: true } }, [ED]);
  on.at(1321);
  assert.deepEqual([on.went, on.shown.offer], [['marathon'], '']);
  const last = skipping({ wait: 0, next: null }, [ED]);
  last.at(1321);
  assert.deepEqual([last.video.currentTime, last.shown.note], [1412, 'Вернуть эндинг']);
  const single = skipping({ wait: 0, next: { auto: false } }, [ED]);
  single.at(1321);
  assert.deepEqual([single.video.currentTime, single.shown.offer, single.went], [1321, 'Следующая серия', []], 'серии подряд выключены – решает зритель');
  const rough = skipping({ wait: 0, next: null }, [{ ...ED, sure: false }]);
  rough.at(1321);
  assert.deepEqual([rough.video.currentTime, rough.shown.offer], [1321, 'Пропустить эндинг']);
});

test('сцена после эндинга: прыгаем к ней, а не к следующей серии', () => {
  const s = skipping({ wait: 0, next: { auto: true } }, [{ ...ED, end: 1380 }]);
  s.at(1321);
  assert.deepEqual([s.video.currentTime, s.went], [1380, []]);
});
