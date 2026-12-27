/** Одна серия на чужом сайте: метки, пропуск, место в серии и переход к следующей. */
import { Overlay } from '../player/overlay';
import { Skipper, type NextUp, type SkipHost } from '../player/skipper';
import { clock } from '../shared/episodes';
import { cleanMarks, type Kind, type Mark } from '../shared/marks';
import type { FoundAnime, MarkSearch, MarksRequest, MarksResponse, Pending, Status } from '../shared/messages';
import { alive, remember, resumeAt, saveMemory, type SeriesMemory, type Settings, type SkipMode } from '../shared/settings';
import { joinMarks } from '../shared/own-marks';
import { askPlayer } from './ask-player';
import { Float, layerParent } from './float';
import { covered } from './rivals';
import { rootOf } from './roots';
import type { Step } from './steps';
import { Timeline } from './timeline';

/** Что идёт. Без anime работают только место в серии и переходы. */
export interface Playing {
  key: string;
  title: string;
  episode: number;
  anime: FoundAnime | null;
}

export interface Travel {
  look(episode: number, step: Step): Promise<boolean>;
  open(episode: number, step: Step, why: Pending['why']): Promise<boolean>;
}

/** Столько ждём, не включит ли следующую серию сам сайт: иначе проскочили бы одну. */
const SITE_TURN_MS = 1500;
/** Списки серий подгружаются не сразу и меняются редко. */
const LOOK_MS = [0, 4000, 15_000];
const LOOK_AGAIN_MS = 60_000;
/** Позже говорить, что меток нет, уже некстати. */
const TELL_S = 60;
/** Нет сети или база занята: спрашиваем ещё. */
const ASK_AGAIN_MS = [0, 5000, 30_000, 120_000];

export class Session implements SkipHost {
  readonly overlay: Overlay;
  private readonly skipper: Skipper;
  private readonly float: Float;
  private readonly timeline: Timeline;
  private readonly undo: Array<() => void> = [];
  private marks: Mark[] = [];
  private search: MarkSearch = 'looking';
  private hasNext = false;
  private settled = false;
  private savedAt = 0;
  private leaving = false;
  private stopped = false;
  /** Что играло, когда начали: реклама и следующая серия бывают в том же самом видео. */
  private readonly src: string;
  private readonly length: number;

  constructor(
    readonly video: HTMLVideoElement,
    readonly playing: Playing,
    private settings: Settings,
    private readonly memory: SeriesMemory,
    private readonly travel: Travel,
    arrived: Pending | null,
    film: boolean,
    /** С какого момента плеер занят этой серией: то, что он скачал раньше, – про другую. */
    private readonly since = 0,
  ) {
    this.src = video.currentSrc;
    this.length = video.duration;
    this.overlay = new Overlay({ doc: document, player: layerParent(video) });
    this.float = new Float(video, this.overlay);
    this.timeline = new Timeline(video, this.overlay.host);
    this.skipper = new Skipper(this);
    this.on(video, 'timeupdate', () => this.tick());
    this.on(video, 'seeked', () => this.tick());
    this.on(video, 'ended', () => void this.finish());
    this.on(video, 'pause', () => this.store(false));
    this.on(window, 'pagehide', () => this.store(false));
    this.on(document, 'visibilitychange', () => this.store(false));
    this.on(document, 'fullscreenchange', () => this.float.place());
    void this.begin(arrived, film);
    void this.loadMarks();
    for (const delay of LOOK_MS) this.later(delay, () => void this.look());
    const timer = window.setInterval(() => void this.look(), LOOK_AGAIN_MS);
    this.undo.push(() => clearInterval(timer));
  }

  private on(target: EventTarget, type: string, listener: () => void): void {
    target.addEventListener(type, listener);
    this.undo.push(() => target.removeEventListener(type, listener));
  }

  /** Идёт ли всё ещё та же серия. */
  private get same(): boolean {
    return this.video.currentSrc === this.src && Math.abs(this.video.duration - this.length) < 5;
  }

  private later(ms: number, run: () => void): void {
    const timer = window.setTimeout(run, ms);
    this.undo.push(() => clearTimeout(timer));
  }

  /* ---------------------------------- начало ---------------------------------- */

  private async begin(arrived: Pending | null, film: boolean): Promise<void> {
    const { video, playing } = this;
    const from = arrived?.why === 'marathon' ? 0 : resumeAt(this.memory.seen[playing.episode]);
    if (arrived) {
      this.say(`${playing.episode} серия${film ? ' – Esc закроет полный экран' : ''}`);
      await this.adBreak();
      if (this.stopped) return;
      if (video.paused) await video.play().catch(() => this.overlay.say('Нажмите на видео, чтобы продолжить', undefined, 0));
    }
    // Сайт и сам может помнить место – даём ему секунду.
    if (from) await new Promise((resolve) => setTimeout(resolve, 1000));
    if (this.stopped || !this.same) return;
    if (from && video.currentTime < 5) {
      video.currentTime = from;
      this.skipper.moved(from);
      this.say(`Продолжаем с ${clock(from)}`, { label: 'С начала', run: () => void (video.currentTime = 0) }, 10_000);
    }
    this.settled = true;
  }

  /** Перед серией бывает реклама – другое видео поверх нашего. Серию под ней не запускаем. */
  private async adBreak(): Promise<void> {
    const others = (): boolean =>
      [document, rootOf(this.video)].some((root) => Array.from(root.querySelectorAll('video')).some((video) => video !== this.video && !video.paused && video.offsetWidth > 200));
    while (!this.stopped && others()) await new Promise((resolve) => setTimeout(resolve, 500));
  }

  private say(...args: Parameters<Overlay['say']>): void {
    this.overlay.say(...args);
    this.float.place();
  }

  /** Метки самого плеера точнее, чего он не знает – берём из базы. */
  private async loadMarks(): Promise<void> {
    let own: Mark[] | null = null;
    let base: Mark[] = [];
    const show = (): void => {
      if (own && own.length + base.length > 0) this.useMarks(joinMarks(own, base));
    };
    const asked = this.baseMarks((marks) => {
      base = marks;
      show();
    });
    // Ответ своего сервера плеер получает иногда позже, чем начинает грузить видео: спрашиваем дважды.
    for (const pause of [0, 3000]) {
      if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
      if (this.stopped) return;
      own = await askPlayer(this.duration, this.since).catch(() => []);
      show();
      if (own.length) break;
    }
    this.search = await asked;
    if (this.search === 'done' && !this.marks.length && this.playing.anime?.sure) await this.tellNone();
  }

  /** Молчание не отличить от поломки, поэтому один раз на сериал говорим, что пропускать нечего. */
  private async tellNone(): Promise<void> {
    if (this.memory.told) return;
    // Реклама и пауза не в счёт: ждём первой минуты самой серии.
    for (let watched = 0; watched < TELL_S; ) {
      if (this.stopped || this.leaving || !this.same) return;
      const watching = this.settled && !this.video.paused && this.ready;
      if (watching && !this.overlay.busy) {
        this.memory.told = true;
        this.save();
        this.say('Опенинг и эндинг в этой серии не отмечены', undefined, 4000);
        return;
      }
      if (watching) watched += 1;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  private async baseMarks(use: (marks: Mark[]) => void): Promise<MarkSearch> {
    const { anime, episode } = this.playing;
    const { duration } = this;
    if (!anime) return 'unknown';
    if (!Number.isInteger(episode)) return 'done';
    for (const pause of ASK_AGAIN_MS) {
      if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
      if (this.stopped || !alive()) return 'failed';
      const request: MarksRequest = { type: 'anirun:marks', malId: anime.malId, titles: [anime.title, anime.name], episode, duration };
      const response = (await chrome.runtime.sendMessage(request).catch(() => null)) as MarksResponse | null;
      // Не уверены в самом аниме – не уверены и в метках.
      if (!response || !('marks' in response)) {
        this.search = 'failed';
        continue;
      }
      const marks = cleanMarks(response.marks, duration).map((mark) => ({ ...mark, sure: mark.sure && anime.sure }));
      if (marks.length) use(marks);
      if (!response.later) return 'done';
      this.search = 'failed';
    }
    return 'failed';
  }

  private useMarks(marks: Mark[]): void {
    // То же самое второй раз отменило бы выбор зрителя.
    if (this.stopped || !this.same || JSON.stringify(marks) === JSON.stringify(this.marks)) return;
    this.marks = marks;
    this.skipper.setMarks(marks);
    this.timeline.setMarks(marks);
    this.tick();
  }

  private async look(): Promise<void> {
    this.hasNext = await this.travel.look(this.playing.episode, 1).catch(() => false);
  }

  /* ---------------------------------- пропуск ---------------------------------- */

  get duration(): number {
    return Number.isFinite(this.video.duration) ? this.video.duration : 0;
  }

  get ready(): boolean {
    // Под рекламой заливки не видно: отказаться от пропуска было бы нельзя.
    return this.video.readyState >= 3 && !covered(this.video);
  }

  modeOf(kind: Kind): SkipMode {
    if (kind === 'recap' || this.memory.watch[kind]) return 'button';
    return kind === 'op' ? this.settings.opening : this.settings.ending;
  }

  remind(kind: Kind, watch: boolean): void {
    if (Boolean(this.memory.watch[kind]) === watch) return;
    if (watch) this.memory.watch[kind] = true;
    else delete this.memory.watch[kind];
    this.save();
  }

  next(): NextUp | null {
    return this.hasNext ? { auto: this.settings.marathon, open: (why) => void this.go(1, why) } : null;
  }

  private tick(): void {
    if (this.stopped || this.leaving || !this.same) return;
    const before = this.overlay.busy;
    this.skipper.tick();
    // Слой переставляется, только пока на нём что-то есть: появилось – ставим сразу.
    if (!before && this.overlay.busy) this.float.place();
    if (Math.abs(this.video.currentTime - this.savedAt) > 5) this.store(false);
  }

  applySettings(settings: Settings): void {
    this.skipper.reconsider(() => {
      if (settings.opening !== this.settings.opening) this.remind('op', false);
      if (settings.ending !== this.settings.ending) this.remind('ed', false);
      this.settings = settings;
    });
  }

  /* ---------------------------------- переходы ---------------------------------- */

  private async finish(): Promise<void> {
    if (this.stopped || this.leaving || !this.same) return;
    this.skipper.cancel();
    this.store(true);
    if (!this.settings.marathon) return;
    await new Promise((resolve) => setTimeout(resolve, SITE_TURN_MS));
    // Сайт переключил сам: новое видео уже идёт.
    if (this.stopped || !this.video.ended || !this.same) return;
    await this.look();
    if (this.hasNext) void this.go(1, 'marathon');
  }

  async go(step: Step, why: Pending['why']): Promise<void> {
    if (this.leaving || this.stopped) return;
    this.leaving = true;
    this.skipper.cancel();
    this.store(this.duration > 0 && this.video.currentTime >= this.skipper.turnsAt() - 1);
    this.overlay.dropButton();
    this.say(`Включаем ${this.playing.episode + step} серию…`, undefined, 8000);
    // Следующая серия открывается в этом же плеере или на новой странице; не вышло – остаёмся.
    this.later(8000, () => (this.leaving = false));
    if ((await this.travel.open(this.playing.episode, step, why)) || this.stopped) return;
    this.leaving = false;
    this.say(step > 0 ? 'Следующей серии на странице нет' : 'Предыдущей серии на странице нет');
  }

  /* ----------------------------------- память ----------------------------------- */

  private store(finished: boolean): void {
    const { video, duration } = this;
    if (!this.settled || this.stopped || !this.same || !(duration > 0) || (this.leaving && !finished)) return;
    this.savedAt = video.currentTime;
    const known = this.memory.seen[this.playing.episode];
    if (!known && !finished && video.currentTime < 5) return;
    this.memory.seen[this.playing.episode] = remember(known, video.currentTime, duration, finished);
    this.save();
  }

  private save(): void {
    void saveMemory(this.playing.key, this.memory).catch(() => undefined);
  }

  status(): Status {
    const { title, episode, anime } = this.playing;
    return { title, line: anime?.episodes ? `Серия ${episode} из ${anime.episodes}` : `Серия ${episode}`, duration: this.duration, marks: this.marks.filter((mark) => mark.kind !== 'recap'), search: this.search };
  }

  /** @param keep записать место; незачем, если серию узнали неверно. */
  stop(keep = true): void {
    if (this.stopped) return;
    if (keep) this.store(false);
    this.stopped = true;
    this.skipper.cancel();
    for (const undo of this.undo.splice(0)) undo();
    this.float.remove();
    this.timeline.remove();
    this.overlay.remove();
  }
}
