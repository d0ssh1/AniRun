/** Всё, что AniRun рисует поверх видео. Живёт в Shadow Root внутри плеера: стили сайта сюда не достают. */
import { clock, type Episode } from '../shared/episodes';
import type { Kind, Mark } from '../shared/marks';
import type { Settings } from '../shared/settings';
import { el, toggle, type Toggle } from './controls';
import controls from './controls.css';
import styles from './overlay.css';

export interface PanelState {
  episodes: Episode[];
  currentId: number;
  /** Доля просмотренного по id серии; 1 – досмотрена. */
  seen: Record<number, number>;
  settings: Settings;
  /** После какой серии остановиться; null – до конца. */
  stopAfter: number | null;
  left: string;
  marks: Mark[];
  /** Метки, которые можно вернуть из AniSkip. */
  restorable: Kind[];
}

export interface PanelActions {
  open(episode: Episode): void;
  settings(patch: Partial<Settings>): void;
  stopAfter(id: number | null): void;
  /** Поставить текущее время началом или концом метки. */
  setMark(kind: Kind, edge: 'start' | 'end'): void;
  dropMark(kind: Kind): void;
  restoreMark(kind: Kind): void;
}

/** Где рисовать. Кнопка серий есть только там, где мы встроились в плеер. */
export interface Place {
  doc: Document;
  player: HTMLElement;
  chip?: HTMLElement;
}

export interface NoteAction {
  label: string;
  run: () => void;
  title?: string;
}

/** Отступ карты от краёв и от полосы времени, px. */
const EDGE = 12;
/** Толщина полосы времени над панелью плеера, px. */
const BAR = 8;

export const KIND_NAME: Record<Kind, string> = { op: 'Опенинг', ed: 'Эндинг', recap: 'Пересказ' };

export class Overlay {
  readonly host: HTMLElement;
  private layer: HTMLElement;
  private corner: HTMLElement;
  private button: HTMLElement | null = null;
  private buttonKey = '';
  private note: HTMLElement | null = null;
  private noteTimer = 0;
  private run: (() => void) | null = null;
  private panel: Panel | null = null;
  private readonly doc: Document;

  /** @param map карта серий; без неё – только кнопки и сообщения. */
  constructor(private readonly at: Place, private readonly map?: { actions: PanelActions; state: () => PanelState }) {
    this.doc = at.doc;
    this.host = el(this.doc, 'div', { className: 'anirun-overlay' });
    this.host.style.cssText = 'all: initial; position: absolute; inset: 0; z-index: 4; pointer-events: none;';
    const root = this.host.attachShadow({ mode: 'open' });
    this.corner = el(this.doc, 'div', { className: 'corner', attrs: { 'aria-live': 'polite' } });
    this.layer = el(this.doc, 'div', { className: 'layer' }, this.corner);
    root.append(el(this.doc, 'style', { textContent: controls + styles }), this.layer);
    // Пробел и Enter на нашей кнопке – это нажатие кнопки, а не пауза.
    root.addEventListener('keydown', (event) => {
      if (['Enter', ' '].includes((event as KeyboardEvent).key)) event.stopPropagation();
    });
    for (const type of ['click', 'dblclick', 'mousedown', 'touchstart']) root.addEventListener(type, (event) => event.stopPropagation());
    at.player.append(this.host);
  }

  /**
   * Кнопка в углу. Повторный вызов с тем же ключом ничего не перерисовывает.
   * С отказом рядом она заливается (см. fill) и в конце срабатывает сама.
   */
  offer(key: string, label: string, run: () => void, decline?: NoteAction): void {
    this.run = run;
    if (this.buttonKey === key) return;
    this.dropButton();
    this.hushUndo();
    this.buttonKey = key;
    this.run = run;
    const main = this.pill({ label, run: () => this.run?.() }, 'main');
    // Вторая такая же надпись под заливкой: буквы меняют цвет ровно там, где проходит её край.
    if (decline) main.append(el(this.doc, 'span', { className: 'fill', textContent: label, attrs: { 'aria-hidden': 'true' } }));
    this.button = el(this.doc, 'div', { className: `offer${decline ? ' is-filling' : ''}` }, decline ? this.pill(decline) : null, main);
    this.corner.append(this.button);
  }

  /** @param passed какая доля ожидания прошла. */
  fill(passed: number): void {
    this.button?.style.setProperty('--passed', String(Math.min(1, passed)));
  }

  dropButton(): void {
    this.button?.remove();
    this.button = null;
    this.buttonKey = '';
    this.run = null;
  }

  /** После пропуска на том же месте – обратная кнопка. */
  undo(label: string, run: () => void): void {
    this.hush();
    const pill = this.pill({
      label,
      run: () => {
        this.hush();
        run();
      },
    });
    pill.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 4.5 4 9l4.5 4.5M4.5 9H14a5.25 5.25 0 0 1 0 10.5H9.5"/></svg>');
    this.note = el(this.doc, 'div', { className: 'offer is-undo' }, pill);
    this.corner.append(this.note);
    this.noteTimer = window.setTimeout(() => this.hush(), 6000);
  }

  /** @param ms сколько держать; 0 – пока не уберут. */
  say(text: string, action?: NoteAction, ms = 6000): void {
    this.hush();
    const run = (): void => {
      this.hush();
      action?.run();
    };
    this.note = el(this.doc, 'div', { className: 'note' }, el(this.doc, 'span', { textContent: text }), action ? this.pill({ ...action, run }) : null);
    this.corner.prepend(this.note);
    if (ms) this.noteTimer = window.setTimeout(() => this.hush(), ms);
  }

  hush(): void {
    clearTimeout(this.noteTimer);
    this.note?.remove();
    this.note = null;
  }

  /** Новая кнопка встаёт на место обратной, а не над ней. */
  private hushUndo(): void {
    if (this.note?.classList.contains('is-undo')) this.hush();
  }

  private pill({ label, run, title }: NoteAction, className = ''): HTMLButtonElement {
    const button = el(this.doc, 'button', { type: 'button', className, title: title ?? '' }, label);
    // Второй щелчок двойного попал бы уже по «Вернуть», которая встаёт на это же место.
    button.addEventListener('click', (event) => event.detail < 2 && run());
    return button;
  }

  setFull(on: boolean): void {
    this.layer.classList.toggle('is-full', on);
    this.place();
  }

  /** Поверх чужого плеера: где его панель кончается, говорят снаружи. */
  floatOver(bottom: number, large: boolean): void {
    this.layer.classList.add('is-free');
    this.layer.classList.toggle('is-full', large);
    this.layer.style.setProperty('--bottom', `${bottom}px`);
  }

  /** Что-нибудь сейчас на экране? */
  get busy(): boolean {
    return this.corner.childElementCount > 0;
  }

  /** Карта открывается над кнопкой серий, правые края у них общие. */
  place(): void {
    const panel = this.panel?.root;
    if (!panel || !this.at.chip) return;
    const area = this.host.getBoundingClientRect();
    const chip = this.at.chip.getBoundingClientRect();
    const left = Math.max(EDGE, Math.min(chip.right - area.left, area.width - EDGE) - panel.offsetWidth);
    // На весь экран панель плеера лежит поверх видео, в окне – под ним.
    const bottom = Math.max(EDGE, area.bottom - chip.top + BAR + EDGE);
    panel.style.left = `${left}px`;
    panel.style.bottom = `${bottom}px`;
    panel.style.maxHeight = `${area.height - bottom - EDGE}px`;
  }

  get panelOpen(): boolean {
    return this.panel !== null;
  }

  togglePanel(on = !this.panel): void {
    if (on === this.panelOpen || !this.map || !this.at.chip) return;
    this.at.chip.setAttribute('aria-expanded', String(on));
    this.corner.hidden = on;
    if (!on) {
      this.panel?.root.remove();
      this.panel = null;
      return;
    }
    this.panel = new Panel(this.doc, this.map.actions);
    this.layer.append(this.panel.root);
    this.panel.update(this.map.state());
    this.place();
    this.panel.reveal();
  }

  update(): void {
    if (this.map) this.panel?.update(this.map.state());
  }

  /** Открыли с клавиатуры: дальше Tab идёт уже по карте. */
  focusPanel(): void {
    this.panel?.focus();
  }

  get focused(): boolean {
    return Boolean(this.host.shadowRoot?.activeElement);
  }

  /** Щелчок попал в наш интерфейс? */
  owns(event: Event): boolean {
    return event.composedPath().includes(this.host);
  }

  remove(): void {
    clearTimeout(this.noteTimer);
    this.host.remove();
  }
}

/** Карта серий: где я, что досмотрено, сколько осталось – и тут же настройки, чтобы не выходить из полного экрана. */
class Panel {
  readonly root: HTMLElement;
  private left: HTMLElement;
  private map: HTMLElement;
  private marathon: Toggle;
  private opening: Toggle;
  private ending: Toggle;
  private endingHint: HTMLElement;
  private stop: HTMLSelectElement;
  private stopRow: HTMLElement;
  private timesTitle: HTMLElement;
  private times: HTMLElement;
  private timesHint: HTMLElement;
  private mapKey = '';
  private marksKey = '';

  constructor(private readonly doc: Document, private readonly actions: PanelActions) {
    this.left = el(doc, 'p', { className: 'left' });
    this.map = el(doc, 'div', { className: 'map', attrs: { role: 'group', 'aria-label': 'Серии' } });
    this.marathon = toggle(doc, 'Включать серии подряд', 'marathon', (marathon) => actions.settings({ marathon }));
    this.opening = toggle(doc, 'Пропускать опенинг', 'opening', (on) => actions.settings({ opening: on ? 'auto' : 'button' }));
    this.ending = toggle(doc, 'Пропускать эндинг', 'ending', (on) => actions.settings({ ending: on ? 'auto' : 'button' }));
    this.stop = el(doc, 'select', { id: 'stop' });
    this.stop.addEventListener('change', () => actions.stopAfter(this.stop.value ? Number(this.stop.value) : null));
    this.stopRow = el(doc, 'div', { className: 'row' }, el(doc, 'label', { textContent: 'Остановиться', htmlFor: 'stop' }), this.stop);
    this.endingHint = el(doc, 'p', { className: 'hint', textContent: 'Сработает, когда серии идут подряд' });
    this.timesTitle = el(doc, 'span');
    this.times = el(doc, 'div', { className: 'times' });
    this.timesHint = el(doc, 'p', { className: 'hint' });
    const summary = el(doc, 'summary', {}, this.timesTitle);
    summary.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
    const details = el(doc, 'details', {}, summary, this.times, this.timesHint);
    // Раскрылось ниже края панели – подвинуть, чтобы не искать.
    details.addEventListener('toggle', () => details.open && details.scrollIntoView({ block: 'nearest' }));
    this.root = el(
      doc,
      'div',
      { className: 'panel', attrs: { role: 'dialog', 'aria-label': 'Серии и марафон' } },
      el(doc, 'section', {}, el(doc, 'div', { className: 'head' }, el(doc, 'h2', { textContent: 'Серии' }), this.left), this.map),
      el(doc, 'section', {}, this.marathon.row, this.stopRow),
      el(doc, 'section', {}, this.opening.row, this.ending.row, this.endingHint, details),
    );
  }

  update(state: PanelState): void {
    const { marathon, opening, ending } = state.settings;
    this.left.textContent = state.left;
    this.marathon.input.checked = marathon;
    this.opening.input.checked = opening === 'auto';
    this.ending.input.checked = ending === 'auto';
    this.endingHint.hidden = marathon || ending !== 'auto';
    this.drawMap(state);
    this.drawMarks(state);
  }

  focus(): void {
    this.map.querySelector<HTMLElement>('[aria-current]')?.focus();
  }

  reveal(): void {
    const current = this.map.querySelector<HTMLElement>('[aria-current]');
    if (current) this.map.scrollTop = current.offsetTop - this.map.clientHeight / 2 + current.offsetHeight / 2;
  }

  private drawMap({ episodes, currentId, seen, stopAfter, settings }: PanelState): void {
    const key = JSON.stringify([currentId, stopAfter, settings.marathon, episodes.map(({ id }) => Math.round((seen[id] ?? 0) * 40))]);
    if (key === this.mapKey) return;
    this.mapKey = key;
    const scroll = this.map.scrollTop;
    const current = episodes.findIndex((episode) => episode.id === currentId);
    const last = stopAfter === null ? episodes.length - 1 : episodes.findIndex((episode) => episode.id === stopAfter);
    this.map.replaceChildren(
      ...episodes.map((episode, index) => {
        const part = seen[episode.id] ?? 0;
        const button = el(this.doc, 'button', {
          type: 'button',
          textContent: String(episode.number),
          title: part >= 1 ? `${episode.name}, просмотрена` : episode.name,
          className: settings.marathon && index > last ? 'is-after' : '',
        });
        button.style.setProperty('--seen', String(part));
        // Десятки стоят столбцами, даже если сезон начинается не с первой серии.
        if (index === 0 && Number.isInteger(episode.number) && episode.number > 1) button.style.gridColumnStart = String(((episode.number - 1) % 10) + 1);
        if (index === current) button.setAttribute('aria-current', 'true');
        else button.addEventListener('click', () => this.actions.open(episode));
        return button;
      }),
    );
    this.map.scrollTop = scroll;

    const ahead = episodes.slice(Math.max(0, current));
    this.stopRow.hidden = !settings.marathon || ahead.length < 2;
    this.stop.replaceChildren(
      el(this.doc, 'option', { value: '', textContent: 'После последней' }),
      ...ahead.slice(0, -1).map((episode, index) =>
        el(this.doc, 'option', { value: String(episode.id), textContent: index === 0 ? 'После этой' : `После ${episode.number}` }),
      ),
    );
    this.stop.value = stopAfter === null ? '' : String(stopAfter);
  }

  /** Время меток: нажатие на число ставит вместо него текущий момент видео. */
  private drawMarks({ marks, restorable }: PanelState): void {
    const key = JSON.stringify([marks, restorable]);
    if (key === this.marksKey) return;
    this.marksKey = key;
    const button = (textContent: string, label: string, className: string, run: () => void): HTMLElement => {
      const node = el(this.doc, 'button', { type: 'button', textContent, className, attrs: { 'aria-label': label } });
      node.addEventListener('click', run);
      return node;
    };
    const cells = (['op', 'ed'] as const).flatMap((kind) => {
      const name = KIND_NAME[kind];
      const mark = marks.find((item) => item.kind === kind);
      const back = restorable.includes(kind) && button('Вернуть', `${name}: вернуть время из AniSkip`, 'word', () => this.actions.restoreMark(kind));
      return [
        el(this.doc, 'span', { textContent: name }),
        ...(mark
          ? [
              button(clock(mark.start), `${name}: начало ${clock(mark.start)}, поставить текущий момент`, 'at', () => this.actions.setMark(kind, 'start')),
              button(clock(mark.end), `${name}: конец ${clock(mark.end)}, поставить текущий момент`, 'at', () => this.actions.setMark(kind, 'end')),
              back || button('Убрать', `${name}: убрать метку`, 'word', () => this.actions.dropMark(kind)),
            ]
          : [button('Отметить начало', `${name}: начинается с текущего момента`, 'at wide', () => this.actions.setMark(kind, 'start')), back || el(this.doc, 'span')]),
      ];
    });
    this.times.replaceChildren(...cells);
    const known = marks.filter((mark) => mark.kind !== 'recap');
    this.timesTitle.textContent = known.length ? 'Тайминги' : 'Таймингов нет, отметить вручную';
    const rough = known.filter((mark) => !mark.sure).map((mark) => KIND_NAME[mark.kind].toLowerCase());
    this.timesHint.textContent = `Нажмите на время, чтобы поставить текущий момент видео.${rough.length ? ` Неточно: ${rough.join(' и ')}, пропуск только кнопкой.` : ''}`;
  }
}
