/**
 * Метки прямо на полосе времени чужого плеера. Плееров десятки, имена классов у всех свои, но полоса
 * у любой одна и та же: широкая и тонкая, а закрашенная часть – ровно та доля, которую уже посмотрели.
 */
import type { Mark } from '../shared/marks';
import { rootOf } from './roots';

const LOOK_MS = 1000;
/** Пока не нашли: столько раз смотрим подряд, потом реже. */
const EAGER = 60;
/** На первых секундах закрашенное слишком короткое, чтобы отличить его от случайного. */
const MIN_SHARE = 0.004;
const THICKEST = 16;

interface Track {
  /** Во всю ширину полосы. */
  rail: Element;
  /** Закрашенная часть; у <input type=range> её нет. */
  played: Element | null;
}

/** На линии тоньше этой голубое теряется на светлом кадре: даём тёмный край. */
const THIN = 4;
/** Ручка ползунка: под ней метку не рисуем. */
const KNOB = 8;

const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

export function findTrack(video: HTMLVideoElement, ours: Element): Track | null {
  const area = video.getBoundingClientRect();
  const share = video.currentTime / video.duration;
  if (!(share > MIN_SHARE) || share > 0.996 || area.width < 200) return null;
  const root = rootOf(video);
  const thin: Array<{ element: Element; box: DOMRect }> = [];
  // Имён тегов не спрашиваем: у Playerjs, например, всё сделано из <pjsdiv>.
  for (const element of Array.from(root.querySelectorAll('body *, :host *')).slice(0, 6000)) {
    if (element === ours || element.localName === 'anirun-marks' || element instanceof SVGElement) continue;
    const box = element.getBoundingClientRect();
    // Полоса – в нижней половине видео или сразу под ним.
    if (box.height < 1 || box.height > 40 || box.width < 2 || box.top < area.top + area.height / 2 || box.bottom > area.bottom + 60) continue;
    if (box.left < area.left - 5 || box.right > area.right + 5) continue;
    if (element instanceof HTMLInputElement) {
      const max = Number(element.max || 100);
      if (element.type === 'range' && box.width > area.width * 0.25 && near(Number(element.value) / max, share, 0.01)) return { rail: element, played: null };
      continue;
    }
    thin.push({ element, box });
  }
  let best: (Track & { score: number }) | null = null;
  for (const rail of thin) {
    if (rail.box.width < area.width * 0.25) continue;
    const slack = Math.max(2, rail.box.width * 0.006);
    for (const played of thin) {
      if (played.element === rail.element || played.box.height > THICKEST || played.box.width >= rail.box.width) continue;
      if (!near(played.box.left, rail.box.left, 3) || !near(played.box.width, rail.box.width * share, slack)) continue;
      if (played.box.top < rail.box.top - 4 || played.box.bottom > rail.box.bottom + 4) continue;
      // Точнее всех – закрашенное, а не загруженное; среди вложенных друг в друга берём самую тонкую: она и нарисована.
      const score = Math.abs(played.box.width - rail.box.width * share) * 4 + rail.box.height + played.box.height;
      if (!best || score < best.score) best = { rail: rail.element, played: played.element, score };
    }
  }
  return best;
}

/** Видимая линия ползунка: сам он выше её, а загруженное рядом нарисовано точно по ней. */
function lineOf(rail: Element, across: DOMRect): { top: number; height: number } {
  for (const element of Array.from(rail.parentElement?.children ?? [])) {
    if (element === rail || element.localName === 'anirun-marks') continue;
    const box = element.getBoundingClientRect();
    if (box.height >= 1 && box.height <= THICKEST && near(box.left, across.left, 2) && near(box.width, across.width, 2)) return box;
  }
  return { top: across.top + across.height / 2 - 2, height: 4 };
}

export class Timeline {
  private readonly row: HTMLElement;
  private track: Track | null = null;
  private marks: Mark[] = [];
  private looks = 0;
  private readonly timer: number;

  constructor(private readonly video: HTMLVideoElement, private readonly ours: Element) {
    this.row = video.ownerDocument.createElement('anirun-marks');
    this.row.setAttribute('aria-hidden', 'true');
    this.row.style.cssText = 'all: initial; position: absolute; display: block; pointer-events: none; overflow: hidden;';
    this.timer = window.setInterval(() => this.tick(), LOOK_MS);
  }

  setMarks(marks: Mark[]): void {
    this.marks = marks.filter(({ kind }) => kind !== 'recap');
    const { duration } = this.video;
    this.row.replaceChildren(
      ...this.marks.map((mark) => {
        const piece = this.video.ownerDocument.createElement('i');
        piece.style.cssText = `all: initial; position: absolute; top: 0; height: 100%; min-width: 3px; background: #8ab4ff; left: ${(mark.start / duration) * 100}%; width: ${((mark.end - mark.start) / duration) * 100}%;`;
        return piece;
      }),
    );
    this.tick();
  }

  private tick(): void {
    // Плеер рисует эти же отрезки сам: Megaplay своими кусками, AnimeVost – прямо на ползунке.
    if (!this.marks.length || rootOf(this.video).querySelector('.jw-timesegment ~ .jw-timesegment, .jw-intro[style*="left"], .jw-outro[style*="left"], input[type="range"][style*="--vt-segs"][style*="rgba"]')) {
      this.row.remove();
      return;
    }
    const { track, row } = this;
    if (track && (!track.rail.isConnected || (track.played && !track.played.isConnected))) this.track = null;
    if (this.track && !this.holds(this.track)) this.track = null;
    if (!this.track) {
      this.looks += 1;
      if (this.looks > EAGER && this.looks % 5) return;
      this.track = findTrack(this.video, this.ours);
      if (!this.track) return;
    }
    const { rail, played } = this.track as Track;
    // Перед закрашенным: пройденное ложится поверх, как в плеере Anime 365.
    const before = played ?? rail;
    if (row.nextSibling !== before) before.before(row);
    this.place(rail, played);
  }

  /** Та ли это всё ещё полоса: загруженное видео поначалу тоже похоже на пройденное. */
  private holds({ rail, played }: Track): boolean {
    const across = rail.getBoundingClientRect().width;
    if (!played || across < 50 || this.video.seeking) return true;
    return near(played.getBoundingClientRect().width, across * (this.video.currentTime / this.video.duration), across * 0.03 + 3);
  }

  private place(rail: Element, played: Element | null): void {
    const { style } = this.row;
    const across = rail.getBoundingClientRect();
    // Плеер спрятал панель: мерить нечего.
    if (across.width < 50) return;
    const line = played?.getBoundingClientRect() ?? lineOf(rail, across);
    const height = Math.min(line.height, THICKEST);
    style.width = `${across.width}px`;
    style.height = `${height}px`;
    style.overflow = height <= THIN ? 'visible' : 'hidden';
    for (const piece of Array.from(this.row.children)) (piece as HTMLElement).style.boxShadow = height <= THIN ? '0 0 0 1px rgba(0, 0, 0, 0.4)' : 'none';
    // Такой ползунок лежит под нами: пройденное и ручку не закрываем.
    const under = !played && getComputedStyle(rail).position === 'static';
    style.clipPath = under ? `inset(-1px -1px -1px ${(this.video.currentTime / this.video.duration) * across.width + KNOB}px)` : 'none';
    const now = this.row.getBoundingClientRect();
    const left = across.left - now.left;
    const top = line.top + (line.height - height) / 2 - now.top;
    if (Math.abs(left) > 0.1) style.left = `${(parseFloat(style.left) || 0) + left}px`;
    if (Math.abs(top) > 0.1) style.top = `${(parseFloat(style.top) || 0) + top}px`;
  }

  remove(): void {
    clearInterval(this.timer);
    this.row.remove();
  }
}
