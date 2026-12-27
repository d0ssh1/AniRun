/**
 * «Место» в зале – один фрейм с плеером. В марафоне их два: в одном идёт серия, во втором
 * тихо грузится следующая. Плеер остаётся родным: субтитры, качество и громкость работают,
 * а здесь он только перекрашивается и получает метки на полосе и кнопку серий.
 */
import type { Mark } from '../shared/marks';
import skin from './skin.css';

const WAIT = 'anirun-wait';

export class Seat {
  readonly doc: Document;
  readonly player: HTMLElement;
  readonly video: HTMLVideoElement;
  /** Кнопка с номером серии в панели плеера. */
  readonly chip: HTMLButtonElement;
  readonly nextButton: HTMLButtonElement;
  private marksRow: HTMLElement;
  /** Те же метки темнее и поверх пройденного: видно, где был опенинг. */
  private passedRow: HTMLElement;
  private undo: Array<() => void> = [];

  private constructor(readonly frame: HTMLIFrameElement, doc: Document, player: HTMLElement, video: HTMLVideoElement) {
    this.doc = doc;
    this.player = player;
    this.video = video;

    if (!doc.querySelector('style[data-anirun]')) {
      const style = doc.createElement('style');
      style.setAttribute('data-anirun', '');
      style.textContent = skin;
      doc.head.append(style);
    }
    doc.documentElement.classList.add('anirun');

    const bar = player.querySelector('.vjs-control-bar');
    this.nextButton = this.barButton('anirun-next', 'Следующая серия (Shift + N)');
    this.nextButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5.5v13l9.5-6.5z"/><path d="M18 5.5v13" /></svg>';
    this.chip = this.barButton('anirun-chip', 'Серии и марафон (E)');
    this.chip.setAttribute('aria-expanded', 'false');
    bar?.querySelector('.vjs-play-control')?.after(this.nextButton);
    // Справа всё на float: right, поэтому «после» полного экрана значит левее него.
    (bar?.querySelector('.vjs-fullscreen-control') ?? this.nextButton).after(this.chip);

    this.marksRow = doc.createElement('div');
    this.marksRow.className = 'anirun-marks';
    const holder = player.querySelector('.vjs-progress-holder');
    const played = holder?.querySelector('.vjs-play-progress');
    played?.before(this.marksRow);
    this.passedRow = doc.createElement('div');
    this.passedRow.className = 'anirun-marks is-passed';
    played?.after(this.passedRow);
    for (const type of ['timeupdate', 'seeking', 'seeked']) this.on(video, type, () => this.passed());
  }

  /** Плеер собирается скриптами сайта уже после загрузки фрейма – ждём его. */
  static async take(frame: HTMLIFrameElement, timeout = 20_000): Promise<Seat | null> {
    const deadline = performance.now() + timeout;
    while (performance.now() < deadline) {
      if (!frame.isConnected) return null;
      const doc = frame.contentDocument;
      const player = doc?.querySelector<HTMLElement>('.video-js');
      const video = player?.querySelector('video');
      if (doc && player && video && player.querySelector('.vjs-progress-holder')) return new Seat(frame, doc, player, video);
      await wait(100);
    }
    return null;
  }

  /** Второй фрейм рядом с первым. Маленький, чтобы его видео не приняли за то, что сейчас смотрят. */
  static spare(url: string, beside: HTMLIFrameElement): HTMLIFrameElement {
    const frame = document.createElement('iframe');
    for (const { name, value } of Array.from(beside.attributes)) if (!['id', 'src', 'class', 'style'].includes(name)) frame.setAttribute(name, value);
    frame.className = WAIT;
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.src = url;
    beside.after(frame);
    return frame;
  }

  private barButton(className: string, title: string): HTMLButtonElement {
    const button = this.doc.createElement('button');
    button.type = 'button';
    button.className = `vjs-control ${className}`;
    button.title = title;
    return button;
  }

  /** Настоящая длина серии. У старых серий видео бывает склеено из частей – тогда меткам верить нельзя. */
  get duration(): number {
    return Number.isFinite(this.video.duration) && this.video.duration > 0 ? this.video.duration : Number(this.video.dataset['duration']) || 0;
  }

  get inParts(): boolean {
    try {
      const sources = JSON.parse(this.video.dataset['sources'] ?? '[]') as Array<{ urls?: string[] }>;
      return (sources[0]?.urls?.length ?? 1) > 1;
    } catch {
      return false;
    }
  }

  get ready(): boolean {
    return this.video.readyState >= 3;
  }

  /** Картинка на том месте, где продолжаем, уже видна. */
  async drawn(): Promise<void> {
    while (this.video.seeking || this.video.readyState < 2) await wait(50);
  }

  on<T extends Event>(target: EventTarget, type: string, listener: (event: T) => void, capture = false): void {
    target.addEventListener(type, listener as EventListener, capture);
    this.undo.push(() => target.removeEventListener(type, listener as EventListener, capture));
  }

  private passed(): void {
    const { duration } = this;
    if (duration > 0) this.passedRow.style.setProperty('--passed', `${(this.video.currentTime / duration) * 100}%`);
  }

  setMarks(marks: Mark[]): void {
    const { duration } = this;
    const pieces = (): HTMLElement[] =>
      (duration > 0 ? marks : []).map((mark) => {
        const piece = this.doc.createElement('i');
        piece.style.left = `${(mark.start / duration) * 100}%`;
        piece.style.width = `${((mark.end - mark.start) / duration) * 100}%`;
        return piece;
      });
    this.marksRow.replaceChildren(...pieces());
    this.passedRow.replaceChildren(...pieces());
    this.passed();
  }

  /** Полный экран раскрывает общий контейнер, сам плеер об этом не знает – говорим ему классом. */
  setFull(on: boolean): void {
    this.doc.documentElement.classList.toggle('anirun-full', on);
    this.player.classList.toggle('vjs-fullscreen', on);
  }

  /** Развернуть запасной фрейм, не показывая: плеер сам подгоняет размер, на это нужна доля секунды. */
  async unfold(): Promise<void> {
    this.frame.classList.add('anirun-ready');
    const deadline = performance.now() + 1200;
    while (performance.now() < deadline) {
      const width = this.frame.clientWidth;
      if (width > 200 && Math.abs(this.player.getBoundingClientRect().width - width) < 3) break;
      await wait(50);
    }
  }

  show(): void {
    this.frame.classList.remove(WAIT, 'anirun-ready');
    this.frame.removeAttribute('aria-hidden');
    this.frame.removeAttribute('tabindex');
  }

  hide(): void {
    this.frame.classList.add(WAIT, 'anirun-ready');
    this.frame.setAttribute('aria-hidden', 'true');
  }

  /** Отпустить плеер: снять слушателей и свои кнопки. */
  release(): void {
    for (const undo of this.undo.splice(0)) undo();
    this.chip.remove();
    this.nextButton.remove();
    this.marksRow.remove();
    this.passedRow.remove();
  }
}

export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
