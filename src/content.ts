/** Точка входа на странице серии: ждёт плеер и заводит при нём марафон. */
import { Marathon } from './marathon';
import page from './player/page.css';
import { Seat } from './player/seat';
import { STATUS_MESSAGE } from './shared/messages';
import { loadMemory, loadSettings, onSettings } from './shared/settings';
import { here, loadSeries, loadTranslations, playerFrame } from './site/anime365';

let marathon: Marathon | null = null;
/** Фрейм, к которому уже подключались (или не смогли): второй раз не пробуем. */
let tried: HTMLIFrameElement | null = null;
let triedDoc: Document | null = null;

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
  const episode = series.episodes.find(({ id }) => id === where.episodeId);
  const translation = translations.find(({ id }) => id === where.translationId);
  if (!episode || !translation) {
    seat.release();
    return;
  }
  marathon = new Marathon(seat, series, episode, translation, settings, memory);
}

/** Сайт листает страницы без перезагрузки, поэтому за плеером приходится присматривать. */
function watch(): void {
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
  if (!frame || frame.contentDocument?.readyState !== 'complete' || (frame === tried && frame.contentDocument === triedDoc)) return;
  tried = frame;
  triedDoc = frame.contentDocument;
  void begin(frame).catch((error: unknown) => console.warn('AniRun:', error));
}

const style = document.createElement('style');
style.textContent = page;
document.head.append(style);

onSettings((settings) => marathon?.applySettings(settings));
chrome.runtime.onMessage.addListener((message: { type?: string }, _sender, reply) => {
  if (message?.type === STATUS_MESSAGE) reply(marathon?.status() ?? null);
});
setInterval(watch, 500);
watch();
