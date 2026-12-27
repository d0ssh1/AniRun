/**
 * Ведущий марафона: следит за временем серии, предлагает пропуск и меняет серии местами.
 *
 * Следующая серия заранее грузится во втором фрейме. Когда текущая кончилась, фреймы меняются
 * местами, а полный экран держит их общий контейнер – поэтому нет ни загрузки, ни выхода из него.
 */
import { Overlay, KIND_NAME, type PanelActions, type PanelState } from './player/overlay';
import { Seat, wait } from './player/seat';
import { clock, count, pickTranslation, span, type Episode, type Translation } from './shared/episodes';
import { borrowEnding, cleanMarks, endsEpisode, markAt, withEdits, type Kind, type Mark, type RawMark } from './shared/marks';
import type { MarksRequest, MarksResponse, Status } from './shared/messages';
import { isWatched, remember, resumeAt, saveMemory, saveSettings, type SeriesMemory, type Settings, type SkipMode } from './shared/settings';
import { embedUrl, loadTranslations, turnPage, type Series } from './site/anime365';

/** За сколько до переключения начинать грузить следующую серию, с. */
const PRELOAD_S = 90;
/** Сколько заливается кнопка, прежде чем сработать самой: успеть заметить и отказаться. */
const FILL_MS = 5000;
/** Плеер отмечает серию просмотренной раз в 5 секунд: старый фрейм живёт ещё немного, чтобы успел. */
const LINGER_MS = 6500;
/** Опенинг почти всегда длится полторы минуты: столько ставим, когда отмечают только начало. */
const OPENING_S = 90;

interface Prepared {
  episode: Episode;
  translation: Translation;
  /** Озвучка той же команды. */
  same: boolean;
  frame: HTMLIFrameElement | null;
  seat: Promise<Seat | null> | null;
}

export class Marathon {
  private overlay!: Overlay;
  private marks: Mark[] = [];
  private known: Mark[] = [];
  private active: Mark | null = null;
  /** Что в этой серии решили посмотреть: само больше не пропускаем. */
  private kept = new Set<Kind>();
  private last = 0;
  private savedAt = 0;
  /** Место в серии уже выбрано: до этого нули плеера затёрли бы запомненное. */
  private settled = false;
  private busy = false;
  private counting = 0;
  private prepared: Prepared | null = null;
  private preparing: Promise<Prepared | null> | null = null;
  private stopAfter: number | null;
  private stopped = false;

  constructor(
    private seat: Seat,
    private readonly series: Series,
    private episode: Episode,
    private translation: Translation,
    private settings: Settings,
    private readonly memory: SeriesMemory,
  ) {
    this.stage.classList.add('anirun-stage');
    this.stopAfter = this.restoreStop();
    document.addEventListener('fullscreenchange', this.onFullscreen);
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('pagehide', this.save);
    document.addEventListener('visibilitychange', this.save);
    this.sit();
    void this.resume();
  }

  get frame(): HTMLIFrameElement {
    return this.seat.frame;
  }

  private get stage(): HTMLElement {
    return this.seat.frame.parentElement as HTMLElement;
  }

  private get index(): number {
    return this.series.episodes.findIndex((episode) => episode.id === this.episode.id);
  }

  private get following(): Episode | null {
    return this.series.episodes[this.index + 1] ?? null;
  }

  /** Марафон идёт дальше этой серии? */
  private get goesOn(): boolean {
    return this.settings.marathon && this.following !== null && this.stopAfter !== this.episode.id;
  }

  /* ----------------------------------- посадка ----------------------------------- */

  /** Серию открыли снова – продолжить с того места, где закрыли. */
  private async resume(): Promise<void> {
    const { seat, episode } = this;
    const { video } = seat;
    const from = resumeAt(this.memory.seen[episode.id]);
    if (from && !seat.inParts) {
      if (video.readyState < 1) await new Promise((resolve) => video.addEventListener('loadedmetadata', resolve, { once: true }));
      if (this.stopped || this.seat !== seat) return;
      // Успели перемотать сами – не спорим.
      if (video.currentTime < 5) {
        video.currentTime = from;
        this.last = from;
        this.overlay.say(`Продолжаем с ${clock(from)}`, { label: 'С начала', run: () => void (video.currentTime = 0) }, 10_000);
      }
    }
    this.settled = true;
  }

  /** Подключиться к плееру в текущем фрейме. */
  private sit(): void {
    const { seat } = this;
    this.overlay = new Overlay(seat, this.actions, () => this.panelState());
    this.active = null;
    this.kept.clear();
    this.known = [];
    this.last = seat.video.currentTime;

    seat.on(seat.video, 'timeupdate', () => this.tick());
    seat.on(seat.video, 'seeked', () => this.tick());
    seat.on(seat.video, 'ended', () => this.finish());
    seat.on(seat.video, 'pause', this.save);
    seat.on<MouseEvent>(seat.chip, 'click', (event) => {
      this.overlay.togglePanel();
      // Мышью – отпускаем кнопку, чтобы пробел снова ставил на паузу. С клавиатуры – ведём к сериям.
      if (event.detail) seat.chip.blur();
      else this.overlay.focusPanel();
    });
    seat.on(seat.nextButton, 'click', () => {
      seat.nextButton.blur();
      if (this.following) void this.go(this.following, 'viewer');
    });
    seat.on(seat.doc, 'pointerdown', (event) => {
      if (this.overlay.panelOpen && !this.overlay.owns(event) && !event.composedPath().includes(seat.chip)) this.overlay.togglePanel(false);
    }, true);
    const inner = seat.doc.defaultView as Window;
    seat.on(inner, 'keydown', this.onKey, true);
    seat.on(inner, 'resize', () => this.overlay.place());
    // Полный экран берёт на себя контейнер: иначе при смене серии браузер из него вышел бы.
    seat.on(seat.player, 'click', (event) => {
      if ((event.target as Element).closest?.('.vjs-fullscreen-control')) this.toggleFull(event);
    }, true);
    seat.on(seat.video, 'dblclick', (event) => this.toggleFull(event), true);

    this.onFullscreen();
    this.label();
    this.applyMarks();
    void this.loadMarks();
    if (this.settings.marathon) void this.find();
  }

  private label(): void {
    const { chip, nextButton } = this.seat;
    const total = this.series.episodes.length;
    chip.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg><span></span> <b></b> <span></span>';
    const [before, after] = Array.from(chip.querySelectorAll('span'));
    const number = chip.querySelector('b');
    if (total > 1 && before && after && number) {
      before.textContent = 'Серия';
      number.textContent = String(this.episode.number);
      after.textContent = `из ${this.series.episodes[total - 1]?.number}`;
    } else if (number) {
      number.textContent = this.episode.name;
    }
    nextButton.hidden = !this.following;
    if (this.following) nextButton.title = `${this.following.name} (Shift + N)`;
  }

  /* ------------------------------------ метки ------------------------------------ */

  private async loadMarks(): Promise<void> {
    const { episode, seat } = this;
    for (let tries = 0; seat.duration === 0 && tries < 100; tries += 1) await wait(200);
    // Склеенное из частей видео отдаёт время каждой части отдельно – метки легли бы мимо.
    if (seat.inParts || seat.duration === 0) return;
    const { duration } = seat;
    let marks = cleanMarks(await this.ask(episode.number, duration), duration);
    if (!marks.some((mark) => mark.kind === 'ed')) {
      const neighbour = this.following ?? this.series.episodes[this.index - 1];
      if (neighbour) marks = borrowEnding(marks, cleanMarks(await this.ask(neighbour.number, duration), duration), duration, duration);
    }
    if (this.seat !== seat || this.stopped) return;
    this.known = marks;
    this.applyMarks();
  }

  private async ask(number: number, duration: number): Promise<RawMark[]> {
    if (!this.series.malId || !Number.isInteger(number)) return [];
    try {
      const request: MarksRequest = { type: 'anirun:marks', malId: this.series.malId, episode: number, duration };
      const response = (await chrome.runtime.sendMessage(request)) as MarksResponse;
      return 'marks' in response ? response.marks : [];
    } catch {
      return [];
    }
  }

  private applyMarks(): void {
    this.marks = withEdits(this.known, this.memory.edits[this.episode.id]);
    this.active = null;
    this.seat.setMarks(this.marks);
    this.overlay.update();
    this.tick();
  }

  private edit(kind: Kind, value: { start: number; end: number } | null | undefined): void {
    const edits = { ...this.memory.edits[this.episode.id] };
    if (value === undefined) delete edits[kind];
    else edits[kind] = value;
    this.memory.edits[this.episode.id] = edits;
    this.kept.add(kind);
    void saveMemory(this.series.id, this.memory);
    this.applyMarks();
  }

  /** Настройка для всех аниме, поправленная выбором в этом. */
  private modeOf(kind: Kind): SkipMode {
    // Пересказ – часть серии, а не заставка: его пропускают только сами.
    if (kind === 'recap' || this.memory.watch[kind]) return 'button';
    return kind === 'op' ? this.settings.opening : this.settings.ending;
  }

  /** Последний выбор зрителя действует и в следующих сериях этого аниме. */
  private remind(kind: Kind, watch: boolean): void {
    if (Boolean(this.memory.watch[kind]) === watch) return;
    if (watch) this.memory.watch[kind] = true;
    else delete this.memory.watch[kind];
    void saveMemory(this.series.id, this.memory).catch(() => undefined);
  }

  private mode(mark: Mark): SkipMode {
    return this.modeOf(mark.kind);
  }

  /* ------------------------------------- время ------------------------------------- */

  private tick(): void {
    if (this.busy || this.stopped) return;
    const { video, duration } = this.seat;
    const time = video.currentTime;
    // Отмотали назад, прямо в опенинг, – значит, хотят его посмотреть.
    const forward = time >= this.last;
    this.last = time;

    const mark = markAt(this.marks, time);
    if (mark !== this.active) {
      this.active = mark;
      if (!mark) this.cancelFill();
      else if (forward) this.skipItself(mark);
    }
    this.offer();

    if (Math.abs(time - this.savedAt) > 5) this.save();
    if (this.overlay.panelOpen) this.overlay.update();
    if (this.goesOn && duration > 0 && !video.paused && time > this.turnsAt() - PRELOAD_S) void this.preload();
  }

  /** Когда серия сменится: на эндинге, если его пропускаем сами, иначе в самом конце. */
  private turnsAt(): number {
    const { duration } = this.seat;
    const ending = this.marks.find((mark) => endsEpisode(mark, duration));
    return ending ? ending.start : duration;
  }

  /** Какая кнопка сейчас уместна. */
  private offer(): void {
    if (this.counting) return;
    const { duration, video } = this.seat;
    const mark = this.active;
    const next = this.following;
    if (mark) {
      if (!endsEpisode(mark, duration)) {
        this.overlay.offer(`skip-${mark.kind}`, `Пропустить ${KIND_NAME[mark.kind].toLowerCase()}`, () => this.skip(mark, 'viewer'));
        return;
      }
      if (next) {
        this.overlay.offer('next', 'Следующая серия', () => {
          this.remind(mark.kind, false);
          void this.go(next, 'viewer');
        });
        return;
      }
    }
    if (next && !this.goesOn && duration > 0 && video.currentTime > duration - 12) this.overlay.offer('next', 'Следующая серия', () => void this.go(next, 'viewer'));
    else this.overlay.dropButton();
  }

  /** Пропустить без нажатий, если так настроено, метке можно верить и зритель не просил её оставить. */
  private skipItself(mark: Mark): void {
    if (!mark.sure || this.mode(mark) !== 'auto' || this.kept.has(mark.kind)) return;
    if (!endsEpisode(mark, this.seat.duration) || this.goesOn) this.startFill(mark);
  }

  /** @param why нажал зритель или дошла заливка. */
  private skip(mark: Mark, why: 'viewer' | 'fill'): void {
    const { video } = this.seat;
    const from = video.currentTime;
    if (why === 'viewer') this.remind(mark.kind, false);
    this.active = null;
    this.last = mark.end;
    video.currentTime = mark.end;
    this.overlay.dropButton();
    this.overlay.undo(`Вернуть ${KIND_NAME[mark.kind].toLowerCase()}`, () => {
      this.kept.add(mark.kind);
      // Пропустили не они, а мы, и зря: в следующих сериях только предложим.
      if (why === 'fill') this.remind(mark.kind, true);
      video.currentTime = from;
    });
  }

  /** Кнопка заливается и срабатывает сама. Рядом – отказ. */
  private startFill(mark: Mark): void {
    const { video, duration } = this.seat;
    const next = endsEpisode(mark, duration) ? this.following : null;
    const name = KIND_NAME[mark.kind].toLowerCase();
    if (next) void this.preload();
    const act = (why: 'viewer' | 'fill'): void => {
      this.cancelFill();
      if (next) void this.go(next, 'marathon');
      else this.skip(mark, why);
    };
    const decline = {
      label: `Смотреть ${name}`,
      title: `В следующих сериях ${name} тоже не пропустится сам`,
      run: () => {
        this.kept.add(mark.kind);
        this.remind(mark.kind, true);
        this.cancelFill();
        this.offer();
      },
    };
    this.overlay.offer(`fill-${mark.kind}`, next ? 'Следующая серия' : `Пропустить ${name}`, () => act('viewer'), decline);
    let passed = 0;
    this.counting = window.setInterval(() => {
      // Под открытой картой серий заливки не видно – ждём, пока её закроют.
      if (video.paused || !this.seat.ready || this.overlay.panelOpen) return;
      passed += 100;
      this.overlay.fill(passed / FILL_MS);
      if (passed >= FILL_MS) act('fill');
    }, 100);
  }

  private cancelFill(): void {
    if (!this.counting) return;
    clearInterval(this.counting);
    this.counting = 0;
    this.overlay.dropButton();
  }

  private finish(): void {
    if (this.busy || this.stopped) return;
    this.cancelFill();
    this.store(true);
    const next = this.following;
    if (!next) this.overlay.say(this.series.episodes.length > 1 ? 'Это была последняя серия' : 'Конец', undefined, 0);
    else if (this.goesOn) void this.go(next, 'marathon');
    else if (this.settings.marathon) this.overlay.say(`Марафон остановлен после ${this.episode.number} серии`, { label: 'Смотреть дальше', run: () => void this.go(next, 'viewer') }, 0);
  }

  /* --------------------------------- смена серии --------------------------------- */

  /** Найти озвучку следующей серии заранее: к концу серии уже известно, есть ли она. */
  private async find(target = this.following): Promise<Prepared | null> {
    if (!target) return null;
    if (this.prepared?.episode.id === target.id) return this.prepared;
    if (this.preparing) await this.preparing;
    if (this.prepared?.episode.id === target.id) return this.prepared;
    this.discard();
    this.preparing = (async () => {
      const picked = pickTranslation(await loadTranslations(target.id), this.translation);
      return picked ? { episode: target, translation: picked.translation, same: picked.same, frame: null, seat: null } : null;
    })().catch(() => null);
    this.prepared = await this.preparing;
    this.preparing = null;
    return this.prepared;
  }

  private async preload(target = this.following): Promise<Prepared | null> {
    const found = await this.find(target);
    if (!found || this.stopped) return null;
    if (!found.frame) {
      found.frame = Seat.spare(embedUrl(found.translation), this.seat.frame);
      found.seat = Seat.take(found.frame);
    }
    return found;
  }

  private discard(): void {
    this.prepared?.frame?.remove();
    this.prepared = null;
  }

  /** @param why кто переключил: сам зритель или марафон. */
  private async go(target: Episode, why: 'viewer' | 'marathon'): Promise<void> {
    if (this.busy || this.stopped) return;
    this.busy = true;
    this.cancelFill();
    // Ушли с эндинга или с самого конца – серия закончена.
    this.store(this.seat.duration > 0 && this.seat.video.currentTime >= this.turnsAt() - 1);
    this.overlay.dropButton();
    this.overlay.togglePanel(false);
    const loading = window.setTimeout(() => this.overlay.say(`Загружается ${target.name}…`, undefined, 0), 250);
    try {
      const found = await this.preload(target);
      if (!found) {
        clearTimeout(loading);
        this.overlay.say(`${target.name} пока не переведена`);
        return;
      }
      const seat = await found.seat;
      if (!seat) {
        clearTimeout(loading);
        this.discard();
        this.overlay.say(`Не удалось загрузить: ${target.name}`, { label: 'Ещё раз', run: () => void this.go(target, why) }, 0);
        return;
      }
      const from = why === 'viewer' ? resumeAt(this.memory.seen[target.id]) : 0;
      if (from) seat.video.currentTime = from;
      for (let waited = 0; !seat.ready && waited < 15_000; waited += 100) await wait(100);
      await seat.unfold();
      if (this.stopped) return;
      clearTimeout(loading);
      this.swap(seat, found, why, from);
    } finally {
      clearTimeout(loading);
      this.busy = false;
    }
  }

  private swap(seat: Seat, { episode, translation, same }: Prepared, why: 'viewer' | 'marathon', from: number): void {
    const old = this.seat;
    const before = { episode: this.episode, time: old.video.currentTime };
    const focused = document.activeElement === old.frame;
    seat.video.playbackRate = old.video.playbackRate;
    seat.video.volume = old.video.volume;
    seat.video.muted = old.video.muted;

    this.overlay.remove();
    seat.show();
    old.hide();
    old.video.pause();
    old.release();
    old.frame.removeAttribute('id');
    seat.frame.id = 'videoFrame';
    setTimeout(() => old.frame.remove(), LINGER_MS);

    const teamBefore = this.translation.authors;
    this.prepared = null;
    this.seat = seat;
    this.episode = episode;
    this.translation = translation;
    this.savedAt = 0;
    this.settled = true;
    if (this.stopAfter !== null && this.series.episodes.findIndex(({ id }) => id === this.stopAfter) < this.index) this.setStop(null);
    this.sit();
    if (focused) seat.frame.contentWindow?.focus();

    seat.video.play().catch(() => this.overlay.say('Нажмите на видео, чтобы продолжить', undefined, 0));
    if (!same) this.overlay.say(`${episode.name} – ${translation.authors || 'другой перевод'}: у ${teamBefore || 'прежней команды'} её нет`, undefined, 9000);
    else if (from) this.overlay.say(`${episode.name} с ${clock(from)}`, { label: 'С начала', run: () => void (seat.video.currentTime = 0) });
    else if (why === 'viewer') this.overlay.say(episode.name, { label: `Вернуться к ${before.episode.number}`, run: () => void this.go(before.episode, 'viewer') });
    else this.overlay.say(episode.name, undefined, 3000);
    void turnPage(translation).catch(() => undefined);
  }

  /* ----------------------------------- управление ----------------------------------- */

  private toggleFull(event: Event): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (document.fullscreenElement) void document.exitFullscreen();
    else void this.stage.requestFullscreen().catch(() => undefined);
  }

  private onFullscreen = (): void => {
    const full = document.fullscreenElement === this.stage;
    this.seat.setFull(full);
    this.overlay.setFull(full);
  };

  private onKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    const target = event.composedPath()[0] as Partial<HTMLElement> | undefined;
    // Выключатель – тоже INPUT, но печатать в нём нечего.
    if (target?.isContentEditable || (/^(?:INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '') && !target?.classList?.contains('toggle'))) return;
    const inside = event.view !== window;
    let used = true;
    if (event.code === 'KeyE' && !event.shiftKey) this.overlay.togglePanel();
    else if (event.code === 'KeyN' && event.shiftKey && this.following) void this.go(this.following, 'viewer');
    else if (event.code === 'KeyP' && event.shiftKey && this.index > 0) void this.go(this.series.episodes[this.index - 1] as Episode, 'viewer');
    else if (event.code === 'KeyF' && !event.shiftKey && inside) this.toggleFull(event);
    else if (event.key === 'Escape' && this.overlay.panelOpen) {
      const byKeys = this.overlay.focused;
      this.overlay.togglePanel(false);
      if (byKeys) this.seat.chip.focus();
    }
    else used = false;
    if (!used) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  private readonly actions: PanelActions = {
    open: (episode) => void this.go(episode, 'viewer'),
    settings: (patch) => {
      void saveSettings(patch);
      // В этом аниме могло быть выбрано «Смотреть», а общая настройка не изменится: применяем сами.
      this.applySettings({ ...this.settings, ...patch }, [...('opening' in patch ? ['op' as const] : []), ...('ending' in patch ? ['ed' as const] : [])]);
    },
    stopAfter: (id) => this.setStop(id),
    setMark: (kind, edge) => {
      const time = this.seat.video.currentTime;
      const mark = this.marks.find((item) => item.kind === kind);
      const { duration } = this.seat;
      const start = edge === 'start' ? time : (mark?.start ?? 0);
      let end = edge === 'end' ? time : (mark?.end ?? 0);
      // Начало сдвинули за конец или конца ещё не было: опенинг – полторы минуты, эндинг – до конца серии.
      if (end <= start + 5) {
        if (edge === 'end') return;
        end = kind === 'ed' ? duration : Math.min(duration, start + OPENING_S);
      }
      this.edit(kind, { start, end });
    },
    dropMark: (kind) => this.edit(kind, null),
    restoreMark: (kind) => this.edit(kind, undefined),
  };

  /** @param chosen что только что переключили в карте: выбор «Смотреть» для этого аниме больше не действует. */
  applySettings(settings: Settings, chosen: Kind[] = []): void {
    const mark = this.active;
    const before = mark && this.mode(mark);
    const counting = this.counting > 0;
    if (chosen.includes('op') || settings.opening !== this.settings.opening) this.remind('op', false);
    if (chosen.includes('ed') || settings.ending !== this.settings.ending) this.remind('ed', false);
    this.settings = settings;
    this.label();
    this.cancelFill();
    // Автопропуск включили прямо во время опенинга – значит, и этот смотреть не хотят.
    if (mark && before !== this.mode(mark)) this.kept.delete(mark.kind);
    if (mark && (counting || before !== this.mode(mark))) this.skipItself(mark);
    this.offer();
    this.overlay.update();
    if (settings.marathon) void this.find();
  }

  /* ------------------------------------- память ------------------------------------- */

  private save = (): void => this.store(false);

  private store(finished: boolean): void {
    const { video, duration } = this.seat;
    if (!this.settled || !(duration > 0) || this.seat.inParts) return;
    this.savedAt = video.currentTime;
    const known = this.memory.seen[this.episode.id];
    // Серию только открыли и закрыли – это ещё не просмотр.
    if (!known && !finished && video.currentTime < 5) return;
    this.memory.seen[this.episode.id] = remember(known, video.currentTime, duration, finished);
    void saveMemory(this.series.id, this.memory).catch(() => undefined);
  }

  private get stopKey(): string {
    return `anirun-stop-${this.series.id}`;
  }

  /** «Остановиться после» живёт, пока открыта вкладка: завтра это уже другой марафон. */
  private restoreStop(): number | null {
    try {
      const id = Number(sessionStorage.getItem(this.stopKey));
      return this.series.episodes.findIndex((episode) => episode.id === id) >= this.index ? id : null;
    } catch {
      return null;
    }
  }

  private setStop(id: number | null): void {
    this.stopAfter = id;
    try {
      if (id === null) sessionStorage.removeItem(this.stopKey);
      else sessionStorage.setItem(this.stopKey, String(id));
    } catch {
      // Хранилище закрыто настройками браузера: остановка сработает и без него.
    }
    this.cancelFill();
    this.offer();
    this.overlay?.update();
  }

  private panelState(): PanelState {
    const seen: Record<number, number> = {};
    for (const [id, value] of Object.entries(this.memory.seen)) seen[Number(id)] = isWatched(value) ? 1 : value.time / value.duration;
    const edits = this.memory.edits[this.episode.id] ?? {};
    return {
      episodes: this.series.episodes,
      currentId: this.episode.id,
      seen,
      settings: { ...this.settings, opening: this.modeOf('op'), ending: this.modeOf('ed') },
      stopAfter: this.stopAfter,
      left: this.leftText(),
      marks: this.marks,
      restorable: this.known.map((mark) => mark.kind).filter((kind) => kind in edits),
    };
  }

  /** «Ещё 10 серий, 3 ч 47 мин, до 23:40». */
  private leftText(): string {
    const { episodes } = this.series;
    const { duration, video } = this.seat;
    if (!this.settings.marathon || !(duration > 0)) return `Всего ${count(episodes.length)}`;
    const until = this.stopAfter === null ? episodes.length - 1 : episodes.findIndex(({ id }) => id === this.stopAfter);
    const ahead = Math.max(0, until - this.index);
    const length = (kind: Kind): number => {
      const mark = this.marks.find((item) => item.kind === kind);
      return this.modeOf(kind) === 'auto' && mark ? mark.end - mark.start : 0;
    };
    const each = duration - length('op') - length('ed');
    const total = (duration - video.currentTime + ahead * each) / (video.playbackRate || 1);
    const ends = new Date(Date.now() + total * 1000).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
    // Больше полусуток подряд никто не смотрит: час окончания только сбил бы с толку.
    return [ahead ? `Ещё ${count(ahead)}` : 'Последняя', span(total), total < 12 * 3600 ? `до ${ends}` : ''].filter(Boolean).join(', ');
  }

  status(): Status {
    const total = this.series.episodes.length;
    return {
      title: this.series.title,
      line: total > 1 ? `Серия ${this.episode.number} из ${this.series.episodes[total - 1]?.number}` : this.episode.name,
      duration: this.seat.duration,
      marks: this.marks.filter((mark) => mark.kind !== 'recap'),
    };
  }

  /** Страница ушла или плеер на ней сменился. */
  stop(): void {
    if (this.stopped) return;
    this.save();
    this.stopped = true;
    this.cancelFill();
    document.removeEventListener('fullscreenchange', this.onFullscreen);
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('pagehide', this.save);
    document.removeEventListener('visibilitychange', this.save);
    this.discard();
    this.overlay.remove();
    this.seat.release();
  }
}
