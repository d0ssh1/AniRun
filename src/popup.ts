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
const marathon = toggle(document, 'Включать серии подряд', 'marathon', (on) => void saveSettings({ marathon: on }));
const opening = toggle(document, 'Пропускать опенинг', 'opening', (on) => void saveSettings({ opening: on ? 'auto' : 'button' }));
const ending = toggle(document, 'Пропускать эндинг', 'ending', (on) => void saveSettings({ ending: on ? 'auto' : 'button' }));
const keys: Array<[string, string[]]> = [
  ['Список серий', ['E']],
  ['Следующая серия', ['Shift', 'N']],
  ['Предыдущая серия', ['Shift', 'P']],
];

document.body.append(
  now,
  el(
    document,
    'section',
    { className: 'set' },
    marathon.row,
    opening.row,
    ending.row,
    el(document, 'p', { textContent: 'Перед пропуском кнопка в плеере заливается 5 секунд: можно отказаться' }),
  ),
  el(
    document,
    'section',
    { className: 'keys' },
    ...keys.map(([text, caps]) => el(document, 'div', {}, text, el(document, 'span', {}, ...caps.map((textContent) => el(document, 'kbd', { textContent }))))),
  ),
  el(document, 'footer', {}, el(document, 'span', { textContent: `AniRun ${chrome.runtime.getManifest().version}` }), el(document, 'span', { textContent: 'Метки из базы AniSkip' })),
);

/** Та же полоса, что под видео: где в серии опенинг и эндинг. */
function timeline({ duration, marks }: Status): HTMLElement[] {
  if (!marks.length || !(duration > 0)) return [el(document, 'p', { className: 'none', textContent: 'Опенинг и эндинг не отмечены' })];
  const pieces = marks.map(({ start, end }) => {
    const piece = el(document, 'i');
    piece.style.left = `${(start / duration) * 100}%`;
    piece.style.width = `${((end - start) / duration) * 100}%`;
    return piece;
  });
  const names = marks.map(({ kind, start }) => el(document, 'span', { className: kind, textContent: `${kind === 'ed' ? 'Эндинг' : 'Опенинг'} ${clock(start)}` }));
  return [el(document, 'div', { className: 'bar', attrs: { 'aria-hidden': 'true' } }, ...pieces), el(document, 'div', { className: 'legend' }, ...names)];
}

function show(settings: Settings): void {
  marathon.input.checked = settings.marathon;
  opening.input.checked = settings.opening === 'auto';
  ending.input.checked = settings.ending === 'auto';
}
onSettings(show);
void loadSettings().then(show);
void status().then((state) => {
  now.replaceChildren(
    ...(state
      ? [el(document, 'h1', { textContent: state.title }), el(document, 'p', { textContent: state.line }), ...timeline(state)]
      : [el(document, 'h1', { textContent: 'Серия не открыта' }), el(document, 'p', { textContent: 'Откройте любую серию на Anime 365. Кнопка со списком серий будет в плеере, справа внизу.' })]),
  );
});
