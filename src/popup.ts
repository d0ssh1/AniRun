import { el, toggle } from './player/controls';
import controls from './player/controls.css';
import { clock } from './shared/episodes';
import { STATUS_MESSAGE, type Status } from './shared/messages';
import { loadSettings, onSettings, saveSettings, type Settings } from './shared/settings';
import styles from './popup.css';

async function status(): Promise<Status | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id === undefined ? null : ((await chrome.tabs.sendMessage(tab.id, { type: STATUS_MESSAGE })) as Status | null);
  } catch {
    return null;
  }
}

document.head.append(el(document, 'style', { textContent: controls + styles }));

const now = el(document, 'section', { className: 'now' });
/** Что было выбрано вместо «само»: выключили здесь – возвращаем это же. */
const manual: Pick<Settings, 'opening' | 'ending'> = { opening: 'button', ending: 'button' };
const marathon = toggle(document, 'Включать серии подряд', 'marathon', (on) => void saveSettings({ marathon: on }));
const opening = toggle(document, 'Пропускать опенинг', 'opening', (on) => void saveSettings({ opening: on ? 'auto' : manual.opening }));
const ending = toggle(document, 'Пропускать эндинг', 'ending', (on) => void saveSettings({ ending: on ? 'auto' : manual.ending }));
const waitHint = el(document, 'p');
const more = el(document, 'button', { type: 'button', className: 'more' }, 'Все настройки');
more.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9m5 0h2M4 17h2m5 0h9"/><circle cx="15.5" cy="7" r="2.5"/><circle cx="8.5" cy="17" r="2.5"/></svg>');
more.addEventListener('click', () => {
  void chrome.runtime.openOptionsPage();
  window.close();
});
/** Чужой сайт, на котором открыто окошко: AniRun на нём можно включить и выключить. */
let host = '';
const site = toggle(document, '', 'site', (on) => {
  void loadSettings().then(({ sites }) => saveSettings({ sites: { ...sites, [host]: on } }));
  // Странице нужна секунда, чтобы узнать серию.
  document.body.classList.toggle('is-off', !on);
  for (const delay of on ? [300, 1500, 3500, 7000] : [300]) setTimeout(() => void refresh(), delay);
});
const siteBlock = el(document, 'section', { className: 'site', hidden: true }, site.row);
const keys: Array<[string, string[]]> = [
  ['Список серий', ['E']],
  ['Следующая серия', ['Shift', 'N']],
  ['Предыдущая серия', ['Shift', 'P']],
];

document.body.append(
  now,
  siteBlock,
  el(
    document,
    'section',
    { className: 'set' },
    marathon.row,
    opening.row,
    ending.row,
    waitHint,
  ),
  el(
    document,
    'section',
    { className: 'keys' },
    ...keys.map(([text, caps]) => el(document, 'div', {}, text, el(document, 'span', {}, ...caps.map((textContent) => el(document, 'kbd', { textContent }))))),
  ),
  el(document, 'footer', {}, el(document, 'span', { textContent: `AniRun ${chrome.runtime.getManifest().version}` }), more),
);

const NO_MARKS: Record<NonNullable<Status['search']>, string> = {
  looking: 'Ищем опенинг и эндинг…',
  done: 'Опенинг и эндинг в этой серии не отмечены',
  failed: 'Не удалось узнать, где опенинг и эндинг',
  unknown: 'Не узнали аниме, поэтому опенинг и эндинг не найти',
};

/** Та же полоса, что под видео: где в серии опенинг и эндинг. */
function timeline({ duration, marks, search = 'done' }: Status): HTMLElement[] {
  if (!marks.length || !(duration > 0)) return [el(document, 'p', { className: 'none', textContent: NO_MARKS[search] })];
  const pieces = marks.map(({ start, end }) => {
    const piece = el(document, 'i');
    piece.style.left = `${(start / duration) * 100}%`;
    piece.style.width = `${((end - start) / duration) * 100}%`;
    return piece;
  });
  const names = marks.map(({ kind, start }) => el(document, 'span', { className: kind, textContent: `${kind === 'ed' ? 'Эндинг' : 'Опенинг'} ${clock(start)}` }));
  return [el(document, 'div', { className: 'bar', attrs: { 'aria-hidden': 'true' } }, ...pieces), el(document, 'div', { className: 'legend' }, ...names)];
}

const seconds = (value: number): string => `${value}\u00a0${value < 5 ? 'секунды' : 'секунд'}`;

function show(settings: Settings): void {
  marathon.input.checked = settings.marathon;
  for (const kind of ['opening', 'ending'] as const) if (settings[kind] !== 'auto') manual[kind] = settings[kind];
  opening.input.checked = settings.opening === 'auto';
  ending.input.checked = settings.ending === 'auto';
  const itself = settings.opening === 'auto' || settings.ending === 'auto';
  waitHint.hidden = !itself;
  waitHint.textContent = settings.wait ? `Перед пропуском есть ${seconds(settings.wait)}, чтобы отказаться` : 'Пропускается сразу, без ожидания';
}
onSettings(show);
void loadSettings().then(show);

/** Что сказать, пока серия не идёт. */
function idle(state: Status | null): [string, string] {
  if (!state) return ['Серия не открыта', 'Откройте любую серию на сайте с аниме и включите видео.'];
  if (state.site?.on) return ['Серия не открыта', 'Включите видео, и AniRun сам узнает, какая это серия.'];
  return ['Здесь AniRun выключен', 'Смотрите здесь аниме? Включите AniRun для этого сайта.'];
}

async function refresh(): Promise<void> {
  const state = await status();
  const playing = state && state.title !== '';
  const [title, line] = playing ? [state.title, state.line] : idle(state);
  now.replaceChildren(el(document, 'h1', { textContent: title }), el(document, 'p', { textContent: line }), ...(playing ? timeline(state) : []));
  siteBlock.hidden = !state?.site;
  document.body.classList.toggle('is-off', state?.site?.on === false);
  // Список серий есть только в плеере Anime 365.
  document.querySelector('.keys')?.classList.toggle('is-short', Boolean(state?.site));
  if (!state?.site) return;
  host = state.site.host;
  site.row.firstChild!.textContent = `Работать на ${host}`;
  site.input.checked = state.site.on;
}
void refresh();
