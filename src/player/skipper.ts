/**
 * Пропуск опенинга и эндинга: следит за временем и решает, какая кнопка нужна и когда она сработает сама.
 * О сайте и плеере ничего не знает – только видео, метки и то, есть ли куда идти дальше.
 */
import { endsEpisode, markAt, type Kind, type Mark } from '../shared/marks';
import type { SkipMode } from '../shared/settings';
import { KIND_NAME, type Overlay } from './overlay';

export interface NextUp {
  /** Серии идут подряд: на эндинге включаем её сами. */
  auto: boolean;
  open(why: 'viewer' | 'marathon'): void;
  /** Начать грузить заранее. */
  prepare?(): void;
}

export interface SkipHost {
  readonly video: HTMLVideoElement;
  readonly overlay: Overlay;
  readonly duration: number;
  /** Видео не ждёт загрузки. */
  readonly ready: boolean;
  /** Сколько секунд заливается кнопка, прежде чем сработать самой; 0 – сразу. */
  readonly wait: number;
  /** Предлагать ли вернуться после пропуска. */
  readonly undo: boolean;
  modeOf(kind: Kind): SkipMode;
  /** Запомнить выбор «смотреть» или «пропускать» для этого аниме. */
  remind(kind: Kind, watch: boolean): void;
  next(): NextUp | null;
}

export class Skipper {
  /** Что в этой серии решили посмотреть: само больше не пропускаем. */
  readonly kept = new Set<Kind>();
  private marks: Mark[] = [];
  private active: Mark | null = null;
  private last: number;
  private counting = 0;

  constructor(private readonly host: SkipHost) {
    this.last = host.video.currentTime;
  }

  setMarks(marks: Mark[]): void {
    this.cancel();
    this.marks = marks;
    this.active = null;
  }

  /** Видео перемотали мы сами: это не возврат назад. */
  moved(time: number): void {
    this.last = time;
  }

  tick(): void {
    const time = this.host.video.currentTime;
    // Отмотали назад, прямо в опенинг, – значит, хотят его посмотреть.
    const forward = time >= this.last;
    this.last = time;

    const mark = markAt(this.marks, time);
    if (mark !== this.active) {
      this.active = mark;
      if (!mark) this.cancel();
      else if (forward && this.skipItself(mark)) return;
    }
    this.offer();
  }

  /** Когда серия сменится: на эндинге, если он до самого конца, иначе в конце. */
  turnsAt(): number {
    const { duration } = this.host;
    const ending = this.marks.find((mark) => endsEpisode(mark, duration));
    return ending ? ending.start : duration;
  }

  /** Применить новые настройки. Автопропуск включили прямо во время опенинга – значит, и этот смотреть не хотят. */
  reconsider(change: () => void): void {
    const mark = this.active;
    const before = mark && this.host.modeOf(mark.kind);
    const counting = this.counting > 0;
    change();
    this.cancel();
    const changed = mark !== null && before !== this.host.modeOf(mark.kind);
    if (mark && changed) this.kept.delete(mark.kind);
    if (mark && (counting || changed) && this.skipItself(mark)) return;
    this.offer();
  }

  /** Какая кнопка сейчас уместна. */
  offer(): void {
    if (this.counting) return;
    const { duration, video, overlay } = this.host;
    const next = this.host.next();
    const mark = this.active && this.host.modeOf(this.active.kind) !== 'off' ? this.active : null;
    if (mark && next && endsEpisode(mark, duration)) {
      overlay.offer('next', 'Следующая серия', () => {
        this.host.remind(mark.kind, false);
        next.open('viewer');
      });
      return;
    }
    // Дальше идти некуда или не знаем как: проматываем титры, а что после них, решит плеер.
    if (mark) {
      overlay.offer(`skip-${mark.kind}`, `Пропустить ${KIND_NAME[mark.kind].toLowerCase()}`, () => this.skip(mark, 'viewer'));
      return;
    }
    if (next && !next.auto && duration > 0 && video.currentTime > duration - 12) overlay.offer('next', 'Следующая серия', () => next.open('viewer'));
    else overlay.dropButton();
  }

  /** Пропустить без нажатий, если так настроено, метке можно верить и зритель не просил её оставить. true – уже пропустили. */
  private skipItself(mark: Mark): boolean {
    if (!mark.sure || this.host.modeOf(mark.kind) !== 'auto' || this.kept.has(mark.kind)) return false;
    const next = this.host.next();
    // Серии подряд выключены: после эндинга зритель решает сам.
    if (!endsEpisode(mark, this.host.duration) || !next || next.auto) return this.fill(mark);
    return false;
  }

  /** @param why нажал зритель или дошла заливка. */
  private skip(mark: Mark, why: 'viewer' | 'fill'): void {
    const { video, overlay } = this.host;
    const from = video.currentTime;
    if (why === 'viewer') this.host.remind(mark.kind, false);
    this.active = null;
    this.last = mark.end;
    video.currentTime = mark.end;
    overlay.dropButton();
    if (!this.host.undo) return;
    overlay.undo(`Вернуть ${KIND_NAME[mark.kind].toLowerCase()}`, () => {
      this.kept.add(mark.kind);
      // Пропустили не они, а мы, и зря: в следующих сериях только предложим.
      if (why === 'fill') this.host.remind(mark.kind, true);
      const over = video.ended;
      video.currentTime = from;
      if (over) void video.play().catch(() => undefined);
    });
  }

  /** Кнопка заливается и срабатывает сама. Рядом – отказ. true – ждать не велели, пропустили сразу. */
  private fill(mark: Mark): boolean {
    const { video, duration, overlay } = this.host;
    const next = endsEpisode(mark, duration) ? this.host.next() : null;
    const wait = this.host.wait * 1000;
    const name = KIND_NAME[mark.kind].toLowerCase();
    next?.prepare?.();
    const act = (why: 'viewer' | 'fill'): void => {
      this.cancel();
      if (next) next.open('marathon');
      else this.skip(mark, why);
    };
    const decline = {
      label: `Смотреть ${name}`,
      title: `В следующих сериях ${name} тоже не пропустится сам`,
      run: () => {
        this.kept.add(mark.kind);
        this.host.remind(mark.kind, true);
        this.cancel();
        this.offer();
      },
    };
    // Под открытой картой серий заливки не видно – ждём, пока её закроют.
    const watching = (): boolean => !video.paused && this.host.ready && !overlay.panelOpen;
    if (!wait && watching()) {
      act('fill');
      return true;
    }
    if (wait) overlay.offer(`fill-${mark.kind}`, next ? 'Следующая серия' : `Пропустить ${name}`, () => act('viewer'), decline);
    let passed = 0;
    this.counting = window.setInterval(() => {
      if (!watching()) return;
      passed += 100;
      if (wait) overlay.fill(passed / wait);
      if (passed >= wait) act('fill');
    }, 100);
    return false;
  }

  cancel(): void {
    if (!this.counting) return;
    clearInterval(this.counting);
    this.counting = 0;
    this.host.overlay.dropButton();
  }
}
