import { test } from 'node:test';
import assert from 'node:assert/strict';
import { borrowEnding, cleanMarks, rawFromLiberty, endsEpisode, markAt, withEdits, type RawMark } from '../src/shared/marks';
import { joinMarks, marksFrom, spansInJson, spansInLine, spansInScript } from '../src/shared/own-marks';
import { count, pickTranslation, sameKind, span, team, type Translation } from '../src/shared/episodes';
import { bare, pickAnime, type CatalogAnime } from '../src/shared/catalog';
import { siteOn } from '../src/any/sites';
import { neighbour } from '../src/any/steps';
import { complete, isWatched, remember, resumeAt } from '../src/shared/settings';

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

test('эндинг подсказывает соседняя серия', () => {
  const next = cleanMarks([raw('ed', 1324, 1417, 1421)], D);
  const [mark] = borrowEnding([], next, D, D);
  assert.equal(mark?.start, 1324);
  assert.equal(mark?.sure, false);
  assert.deepEqual(borrowEnding([], next, 1500, D), []);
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
  assert.deepEqual(complete({ marathon: false, opening: 'button', ending: 'button', offers: 2 }), { marathon: false, opening: 'auto', ending: 'auto', sites: {} });
  assert.deepEqual(complete({ marathon: true, opening: 'button', ending: 'auto' }), { marathon: true, opening: 'button', ending: 'auto', sites: {} });
  assert.deepEqual(complete(undefined), { marathon: true, opening: 'auto', ending: 'auto', sites: {} });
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
