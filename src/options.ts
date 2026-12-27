/** Страница настроек. Пример наверху ведёт тот же код, что и плеер, поэтому кнопка в нём ведёт себя ровно так, как настроено. */
import { el, segments, toggle } from './player/controls';
import controls from './player/controls.css';
import { Overlay } from './player/overlay';
import { Skipper } from './player/skipper';
import type { Kind, Mark } from './shared/marks';
import { countWatched, DEFAULTS, forgetWatched, loadSettings, onSettings, saveSettings, WAITS, type ResumeMode, type Settings, type SkipMode, type Wait } from './shared/settings';
import styles from './options.css';

document.head.append(el(document, 'style', { textContent: controls + styles }));

let settings: Settings = DEFAULTS;
const save = (patch: Partial<Settings>): void => {
  settings = { ...settings, ...patch };
  void saveSettings(patch);
  show();
};

/* ------------------------------------- пример ------------------------------------- */

const LENGTH = 1420;
const MARKS: Mark[] = [
  { kind: 'op', start: 96, end: 186, sure: true },
  { kind: 'ed', start: 1320, end: 1410, sure: true },
];
const STEP_MS = 50;

class Example {
  readonly root: HTMLElement;
  private readonly frame: HTMLElement;
  private readonly again: HTMLButtonElement;
  private readonly caption: HTMLElement;
  private kind: Kind = 'op';
  private overlay: Overlay | null = null;
  private skipper: Skipper | null = null;
  private timer = 0;

  constructor() {
    const marks = (): HTMLElement[] => MARKS.map(({ start, end }) => {
      const piece = el(document, 'i');
      piece.style.left = `${(start / LENGTH) * 100}%`;
      piece.style.width = `${((end - start) / LENGTH) * 100}%`;
      return piece;
    });
    this.frame = el(document, 'div', { className: 'frame' });
    this.again = el(document, 'button', { type: 'button', className: 'again', textContent: 'Показать ещё раз', hidden: true });
    this.again.addEventListener('click', () => this.play());
    this.caption = el(document, 'p', { className: 'caption', attrs: { 'aria-live': 'polite' } });
    this.frame.append(this.caption, this.again);
    this.root = el(document, 'section', { className: 'example', attrs: { 'aria-label': 'Как это выглядит в плеере' } }, this.frame, el(document, 'div', { className: 'track' }, ...marks(), el(document, 'div', { className: 'played' }, ...marks())));
  }

  /** Что происходит, словами: когда кнопок нет, по картинке этого не понять. */
  private describe(): string {
    const [mode, name] = this.kind === 'op' ? [settings.opening, 'опенинг'] : [settings.ending, 'эндинг'];
    if (mode === 'off') return `Пример: ${name} идёт целиком, кнопки нет`;
    if (mode === 'button') return `Пример: ${name} ждёт вашего нажатия`;
    if (this.kind === 'ed' && settings.marathon) return settings.wait ? 'Пример: после эндинга включится следующая серия' : 'Пример: на эндинге сразу включается следующая серия';
    if (!settings.wait) return `Пример: ${name} пропущен сразу`;
    return `Пример: так это выглядит в плеере на ${this.kind === 'op' ? 'опенинге' : 'эндинге'}`;
  }

  /** Серия подходит к опенингу или эндингу – дальше всё по настройкам. */
  play(kind = this.kind): void {
    this.stop();
    this.kind = kind;
    this.caption.textContent = this.describe();
    const { frame } = this;
    this.again.hidden = true;
    const video = { currentTime: MARKS.find((mark) => mark.kind === kind)!.start - 0.8, paused: false, ended: false } as HTMLVideoElement;
    const overlay = new Overlay({ doc: document, player: frame });
    overlay.floatOver(16, false);
    const skipper = new Skipper({
      video,
      overlay,
      duration: LENGTH,
      ready: true,
      wait: settings.wait,
      undo: settings.undo,
      modeOf: (kind) => (kind === 'op' ? settings.opening : settings.ending),
      remind: () => undefined,
      next: () => ({
        auto: settings.marathon,
        open: () => {
          overlay.dropButton();
          skipper.setMarks([]);
          video.currentTime = 0;
        },
      }),
    });
    skipper.setMarks(MARKS);
    this.overlay = overlay;
    this.skipper = skipper;
    let quiet = 0;
    this.timer = window.setInterval(() => {
      video.currentTime += STEP_MS / 1000;
      skipper.tick();
      this.root.style.setProperty('--at', `${(video.currentTime / LENGTH) * 100}%`);
      // На экране больше ничего не происходит – пример закончен.
      quiet = overlay.busy ? 0 : quiet + STEP_MS;
      if (quiet < 2500) return;
      this.stop();
      this.again.hidden = false;
    }, STEP_MS);
  }

  private stop(): void {
    clearInterval(this.timer);
    this.skipper?.cancel();
    this.overlay?.remove();
    this.overlay = null;
  }
}
const example = new Example();

/* ------------------------------------- строки ------------------------------------- */

const MODES: Array<[SkipMode, string]> = [
  ['auto', 'Пропускать'],
  ['button', 'По кнопке'],
  ['off', 'Не пропускать'],
];
const opening = segments(document, 'Опенинг', MODES, (value) => {
  save({ opening: value });
  example.play('op');
});
const ending = segments(document, 'Эндинг', MODES, (value) => {
  save({ ending: value });
  example.play('ed');
});
const wait = segments(
  document,
  'Ждать перед пропуском',
  WAITS.map((value): [Wait, string] => [value, value ? `${value} с` : 'Сразу']),
  (value) => {
    save({ wait: value });
    example.play();
  },
);
const undo = toggle(document, 'Кнопка «Вернуть» после пропуска', 'undo', (on) => {
  save({ undo: on });
  example.play('op');
});
const marathon = toggle(document, 'Включать серии подряд', 'marathon', (on) => {
  save({ marathon: on });
  example.play('ed');
});
const RESUME: Array<[ResumeMode, string]> = [
  ['auto', 'Продолжить'],
  ['ask', 'Спросить'],
  ['off', 'Сначала'],
];
const resume = segments(document, 'Серия, которую не досмотрели', RESUME, (value) => save({ resume: value }));

const hint = (textContent: string): HTMLElement => el(document, 'p', { className: 'hint', textContent });
const waitHint = hint('');
const sites = el(document, 'div', { className: 'sites' });
const watched = el(document, 'div', { className: 'row', hidden: true });
const word = (textContent: string, label: string, run: () => void): HTMLButtonElement => {
  const button = el(document, 'button', { type: 'button', className: 'word', textContent, attrs: { 'aria-label': label } });
  button.addEventListener('click', run);
  return button;
};

const group = (title: string, ...children: Array<HTMLElement>): HTMLElement => el(document, 'section', { className: 'group' }, el(document, 'h2', { textContent: title }), ...children);

/** Настройки до сброса: вернуть их можно, пока страница открыта. */
let before: Settings | null = null;
const reset = word('', '', () => {
  const { sites: chosen, ...rest } = before ?? DEFAULTS;
  before = before ? null : settings;
  save(rest);
  example.play();
});

document.body.append(
  el(
    document,
    'main',
    {},
    el(document, 'header', {}, el(document, 'img', { src: 'icons/icon128.png', alt: '', width: 40, height: 40 }), el(document, 'h1', { textContent: 'Настройки AniRun' })),
    example.root,
    group('Пропуск', opening.row, ending.row, wait.row, waitHint, undo.row, watched),
    group('Просмотр', marathon.row, resume.row, hint('Если плеер сам запоминает место, AniRun предложит своё, только когда оно дальше.')),
    group('Сайты', sites),
    el(document, 'footer', {}, el(document, 'span', { textContent: `AniRun ${chrome.runtime.getManifest().version}. Метки: AniSkip, AniLiberty` }), reset),
  ),
);

function drawSites(): void {
  const chosen = Object.entries(settings.sites).sort(([a], [b]) => a.localeCompare(b));
  const rows = chosen.map(([host, on]) => {
    const { row, input } = toggle(document, host, `site-${host}`, (value) => save({ sites: { ...settings.sites, [host]: value } }));
    input.checked = on;
    const drop = word('Забыть', `Забыть выбор для ${host}`, () => {
      const { [host]: _dropped, ...rest } = settings.sites;
      save({ sites: rest });
    });
    return el(document, 'div', { className: 'site' }, drop, row);
  });
  const key = JSON.stringify(chosen);
  if (sites.dataset['key'] === key) return;
  sites.dataset['key'] = key;
  sites.replaceChildren(...rows, hint(rows.length ? 'На остальных сайтах с аниме AniRun включается сам.' : 'На сайтах с аниме AniRun включается сам. Другой сайт можно включить в окошке расширения, пока он открыт.'));
}

async function drawWatched(): Promise<void> {
  const number = await countWatched();
  watched.hidden = !number;
  if (!number) return;
  watched.replaceChildren(
    el(document, 'span', { textContent: `В ${number} аниме вы выбрали смотреть опенинг или эндинг` }),
    word('Снова пропускать', 'Снова пропускать опенинг и эндинг во всех аниме', () => void forgetWatched().then(drawWatched)),
  );
}

function show(): void {
  opening.set(settings.opening);
  ending.set(settings.ending);
  wait.set(settings.wait);
  resume.set(settings.resume);
  undo.input.checked = settings.undo;
  marathon.input.checked = settings.marathon;
  const itself = settings.opening === 'auto' || settings.ending === 'auto';
  wait.row.classList.toggle('is-idle', !itself);
  waitHint.textContent = !itself
    ? 'Сейчас всё пропускается только по кнопке, ждать нечего.'
    : settings.wait
      ? 'Пока кнопка заполняется, можно отказаться или пропустить раньше.'
      : settings.undo
        ? 'Передумать можно и после пропуска: появится кнопка «Вернуть».'
        : 'Вернуться к опенингу или эндингу можно будет только перемоткой.';
  const { sites: _sites, ...now } = settings;
  const { sites: _none, ...usual } = DEFAULTS;
  const same = JSON.stringify(now) === JSON.stringify(usual);
  if (!same) before = null;
  reset.hidden = same && !before;
  reset.textContent = before ? 'Отменить сброс' : 'Сбросить настройки';
  drawSites();
}

onSettings((next) => {
  settings = next;
  show();
});
void loadSettings().then((loaded) => {
  settings = loaded;
  show();
  example.play();
});
void drawWatched();
