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
/** Ручка системного ползунка: измерить её нельзя. */
const KNOB = 8;
/** Ручки нет: тонкая граница между просмотренным и нет. */
const EDGE = 1;
/** Впереди и на уже просмотренном: видно и метку, и докуда дошли. */
const AHEAD = '#8ab4ff';
const PASSED = '#5b7fc4';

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

/** Сколько места оставить под ручку плеера: многие показывают её только под мышью, поэтому смотрим каждый раз. */
function knobAt(rail: Element, played: Element, x: number, line: { top: number; height: number }): number {
  const round = (width: number, height: number): boolean => width >= 8 && width <= 24 && Math.abs(width - height) <= 4 && height > line.height + 2;
  for (const pseudo of ['::before', '::after']) {
    const { content, width, height, opacity, display } = getComputedStyle(played, pseudo);
    if (content !== 'none' && content !== 'normal' && display !== 'none' && Number(opacity) > 0.3 && round(parseFloat(width), parseFloat(height))) return parseFloat(width) / 2 + EDGE;
  }
  for (const element of Array.from((rail.parentElement ?? rail).querySelectorAll('*')).slice(0, 200)) {
    if (element.closest('anirun-marks')) continue;
    const box = element.getBoundingClientRect();
    if (!round(box.width, box.height) || !near(box.left + box.width / 2, x, 6) || !near(box.top + box.height / 2, line.top + line.height / 2, 4)) continue;
    if (element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return box.width / 2 + EDGE;
  }
  return EDGE;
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
        piece.style.cssText = `all: initial; position: absolute; top: 0; height: 100%; min-width: 3px; left: ${(mark.start / duration) * 100}%; width: ${((mark.end - mark.start) / duration) * 100}%;`;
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
    // Поверх закрашенного: где был опенинг, видно и после него.
    const under = played ?? rail;
    if (under.nextSibling !== row) under.after(row);
    const layer = getComputedStyle(under).zIndex;
    row.style.zIndex = layer;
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
    const at = (this.video.currentTime / this.video.duration) * across.width;
    this.shade(at, across.width);
    const gap = played ? knobAt(rail, played, across.left + at, line) : KNOB;
    style.maskImage = `linear-gradient(to right, #000 ${at - gap}px, transparent ${at - gap}px ${at + gap}px, #000 ${at + gap}px)`;
    const now = this.row.getBoundingClientRect();
    const left = across.left - now.left;
    const top = line.top + (line.height - height) / 2 - now.top;
    if (Math.abs(left) > 0.1) style.left = `${(parseFloat(style.left) || 0) + left}px`;
    if (Math.abs(top) > 0.1) style.top = `${(parseFloat(style.top) || 0) + top}px`;
  }

  /** Просмотренная часть метки темнее. */
  private shade(at: number, width: number): void {
    const { duration } = this.video;
    this.marks.forEach((mark, index) => {
      const from = (mark.start / duration) * width;
      const passed = Math.max(0, at - from);
      (this.row.children[index] as HTMLElement).style.background = `linear-gradient(to right, ${PASSED} ${passed}px, ${AHEAD} ${passed}px)`;
    });
  }

  remove(): void {
    clearInterval(this.timer);
    this.row.remove();
  }
}
