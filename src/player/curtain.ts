/** Занавес над плеером Anime 365: вместо чёрного прямоугольника и мелькания двух панелей. */
import { el } from './controls';
import styles from './curtain.css';

const NAME = 'anirun-curtain';

function curtainOf(frame: HTMLIFrameElement): HTMLElement | null {
  return frame.parentElement?.querySelector<HTMLElement>(`:scope > .${NAME}`) ?? null;
}

export function raiseCurtain(frame: HTMLIFrameElement): HTMLElement | null {
  const { parentElement: stage } = frame;
  if (!stage || curtainOf(frame)) return null;
  const host = el(document, 'div', { className: NAME, attrs: { 'aria-hidden': 'true' } });
  host.attachShadow({ mode: 'open' }).append(
    el(document, 'style', { textContent: styles }),
    el(document, 'div', { className: 'ring' }),
    el(document, 'div', { className: 'line' }, el(document, 'i')),
    el(document, 'div', { className: 'bar' }),
  );
  host.addEventListener('animationend', (event) => event.target === host && host.remove());
  frame.after(host);
  return host;
}

/** Докуда досмотрено: полоса с первого мгновения стоит там же, где будет у плеера. */
export function setCurtain(host: HTMLElement, share: number): void {
  host.style.setProperty('--at', `${share * 100}%`);
}

export function lowerCurtain(frame: HTMLIFrameElement): void {
  curtainOf(frame)?.classList.add('is-leaving');
}
