/** Держит наш слой точно над видео в чужом плеере и поднимает кнопку над его панелью, когда та видна. */
import type { Overlay } from '../player/overlay';
import { covered, Rivals } from './rivals';
import { rootOf } from './roots';

/** Отступ кнопки от панели плеера и от края видео, если панели нет, px. */
const GAP = 16;
const FREE = 40;
/** Выше этой доли видео – уже не панель, а слой для щелчков или меню. */
const BAR_SHARE = 0.3;

/** Куда класть слой, чтобы его было видно: полный экран и «верхний слой» показывают только своё содержимое. */
export function layerParent(video: HTMLVideoElement): HTMLElement {
  const full = rootOf(video).fullscreenElement;
  if (full instanceof HTMLElement && full !== video && full.contains(video)) return full;
  return video.closest<HTMLElement>(':popover-open, dialog[open]') ?? video.ownerDocument.body;
}

function seen(element: Element, stop: Element | null): boolean {
  let shown = 1;
  for (let node: Element | null = element; node && node !== stop; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    shown *= Number(style.opacity);
  }
  return shown > 0.3;
}

/** На сколько от низа видео поднимается видимая сейчас панель плеера; 0 – панели нет. */
export function barHeight(video: HTMLVideoElement, area: DOMRect, ours: Element): number {
  const root = rootOf(video);
  let height = 0;
  for (const share of [0.08, 0.5, 0.92]) {
    for (const element of root.elementsFromPoint(area.left + area.width * share, area.bottom - 12)) {
      if (element === ours || element === video) continue;
      if (element.contains(video)) break;
      const box = element.getBoundingClientRect();
      if (box.width < area.width * 0.5 || box.height > area.height * BAR_SHARE || box.height < 12) continue;
      if (box.bottom < area.bottom - 30 || !seen(element, video.parentElement)) continue;
      height = Math.max(height, area.bottom - box.top);
    }
  }
  return Math.min(height, 120);
}

export class Float {
  private timer = 0;
  private readonly rivals = new Rivals();

  constructor(private readonly video: HTMLVideoElement, private readonly overlay: Overlay) {
    overlay.host.style.cssText = 'all: initial; position: fixed; z-index: 2147483000; pointer-events: none;';
    this.place();
    // Панель плеера прячется без событий, страница прокручивается, плеер растягивается – проще смотреть самим.
    this.timer = window.setInterval(() => {
      if (!this.overlay.offering) this.rivals.show();
      if (this.overlay.busy) this.place();
    }, 200);
  }

  place(): void {
    const { video, overlay } = this;
    const { host } = overlay;
    const parent = layerParent(video);
    if (host.parentElement !== parent) parent.append(host);
    const area = video.getBoundingClientRect();
    const { style } = host;
    style.visibility = covered(video) ? 'hidden' : 'visible';
    if (overlay.offering) this.rivals.hide(video, area);
    style.width = `${area.width}px`;
    style.height = `${area.height}px`;
    // Внутри сдвинутого через transform родителя fixed считается от него: поправляем по факту.
    const now = host.getBoundingClientRect();
    style.left = `${(parseFloat(style.left) || 0) + area.left - now.left}px`;
    style.top = `${(parseFloat(style.top) || 0) + area.top - now.top}px`;
    const bar = barHeight(video, area, host);
    overlay.floatOver(bar ? bar + GAP : Math.min(FREE, area.height * 0.08), area.width > 1000);
  }

  remove(): void {
    clearInterval(this.timer);
    this.rivals.show();
  }
}
