/** Точка входа на странице серии: ждёт плеер и заводит при нём марафон. */
import { cover } from './cover';
import { Marathon } from './marathon';
import page from './player/page.css';
import { lowerCurtain } from './player/curtain';
import { Seat, wait } from './player/seat';
import { STATUS_MESSAGE } from './shared/messages';
import { alive, loadMemory, loadSettings, onForgotten, onSettings } from './shared/settings';
import { here, loadSeries, loadTranslations, playerFrame } from './site/anime365';

let marathon: Marathon | null = null;
/** Фрейм, к которому уже подключались (или не смогли): второй раз не пробуем. */
let tried: HTMLIFrameElement | null = null;
let triedDoc: Document | null = null;
/** Плеер ищем по одному разу: сначала во фрейме лежит пустая заготовка, и вторая попытка сбивала бы первую. */
let starting = false;

async function begin(frame: HTMLIFrameElement): Promise<void> {
  const where = here();
  if (!where) return;
  const [seat, series, translations, settings, memory] = await Promise.all([
    Seat.take(frame),
    loadSeries(where.seriesId, where.episodeId),
    loadTranslations(where.episodeId),
    loadSettings(),
    loadMemory(where.seriesId),
  ]);
  if (!seat || !frame.isConnected || frame !== playerFrame()) return;
  triedDoc = seat.doc;
  // Пока грузилось, сайт открыл в этом же фрейме другое – начнём заново.
  if (here()?.translationId !== where.translationId || here()?.episodeId !== where.episodeId) {
    seat.release();
    triedDoc = null;
    return;
  }
  const episode = series.episodes.find(({ id }) => id === where.episodeId);
  const translation = translations.find(({ id }) => id === where.translationId);
  if (!episode || !translation) {
    seat.release();
    return;
  }
  marathon = new Marathon(seat, series, episode, translation, settings, memory);
  await Promise.race([marathon.placed.then(() => seat.drawn()), wait(2000)]);
}

/** Сайт листает страницы без перезагрузки, поэтому за плеером приходится присматривать. */
function watch(): void {
  if (!alive()) {
    clearInterval(timer);
    return;
  }
  const frame = playerFrame();
  if (marathon && (marathon.frame !== frame || marathon.frame.contentDocument !== triedDoc)) {
    // Смена серии внутри марафона – не чужой плеер.
    if (marathon.frame === frame && frame !== tried) {
      tried = frame;
      triedDoc = frame.contentDocument;
      return;
    }
    marathon.stop();
    marathon = null;
  }
  // Сайт сам открыл другую серию: её плеер тоже грузится под занавесом.
  if (frame && frame !== tried) void cover(frame);
  if (!frame || starting || (frame === tried && frame.contentDocument === triedDoc)) return;
  tried = frame;
  triedDoc = frame.contentDocument;
  starting = true;
  void begin(frame)
    .catch((error: unknown) => alive() && console.warn('AniRun:', error))
    .finally(() => {
      starting = false;
      lowerCurtain(frame);
    });
}

const style = document.createElement('style');
style.textContent = page;
document.head.append(style);

onSettings((settings) => marathon?.applySettings(settings));
onForgotten(() => marathon?.forget());
chrome.runtime.onMessage.addListener((message: { type?: string }, _sender, reply) => {
  if (message?.type === STATUS_MESSAGE) reply(marathon?.status() ?? null);
});
const timer = setInterval(watch, 500);
watch();
