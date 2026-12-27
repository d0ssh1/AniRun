/**
 * Полный экран без нажатия. Новая страница развернуть видео сама не может: браузер ждёт щелчка.
 * Поэтому разворачивается окно браузера, а плеер поднимается в «верхний слой» и занимает его целиком.
 * Фрейм при этом не переезжает в другое место страницы – иначе он загрузился бы заново.
 */
const STYLE: Record<string, string> = {
  position: 'fixed',
  inset: '0',
  width: '100vw',
  height: '100vh',
  'min-width': '0',
  'max-width': 'none',
  'max-height': 'none',
  margin: '0',
  padding: '0',
  border: '0',
  overflow: 'hidden',
  color: 'inherit',
  background: '#000',
  transform: 'none',
};

let film: { element: HTMLElement; style: string | null; popover: string | null; overflow: string } | null = null;

export function filmOn(): boolean {
  return film !== null;
}

export function filmLost(): boolean {
  return film !== null && !film.element.isConnected;
}

export function enterFilm(element: HTMLElement): void {
  if (film?.element === element) return;
  leaveFilm();
  const root = element.ownerDocument.documentElement;
  film = { element, style: element.getAttribute('style'), popover: element.getAttribute('popover'), overflow: root.style.overflow };
  for (const [name, value] of Object.entries(STYLE)) element.style.setProperty(name, value, 'important');
  element.setAttribute('popover', 'manual');
  element.showPopover();
  root.style.overflow = 'hidden';
  // Чтобы пробел и стрелки сразу достались плееру.
  if (element instanceof HTMLIFrameElement) element.focus({ preventScroll: true });
}

export function leaveFilm(): void {
  if (!film) return;
  const { element, style, popover, overflow } = film;
  film = null;
  if (element.matches(':popover-open')) element.hidePopover();
  for (const [name, value] of [['popover', popover], ['style', style]] as const) {
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  }
  element.ownerDocument.documentElement.style.overflow = overflow;
}

/** Плеер целиком, с его панелью: самый внешний блок того же размера, что и видео. */
export function playerBox(video: HTMLVideoElement): HTMLElement {
  const area = video.getBoundingClientRect();
  let box: HTMLElement = video;
  for (let node = video.parentElement; node && node !== video.ownerDocument.body; node = node.parentElement) {
    const size = node.getBoundingClientRect();
    if (Math.abs(size.width - area.width) > 4 || size.height < area.height - 4 || size.height > area.height + 90) {
      if (size.width > area.width + 4) break;
      continue;
    }
    box = node;
  }
  return box;
}
