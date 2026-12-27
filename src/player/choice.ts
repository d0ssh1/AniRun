/** Выпадающий список в виде меню плеера: системный выглядит чужим и вылезает за край видео. */
import { el } from './controls';

export interface Option {
  value: string;
  text: string;
}

/** Отступ списка от кнопки и от края плеера, px. */
const GAP = 4;
const EDGE = 8;
/** Шесть строк с половиной: по срезанной видно, что список длиннее. */
const HEIGHT = 195 + 8;

export class Choice {
  readonly root: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly text: HTMLElement;
  private readonly list: HTMLElement;
  private options: Option[] = [];
  private value = '';
  private drawn = '';

  constructor(private readonly doc: Document, label: string, private readonly onChange: (value: string) => void) {
    this.text = el(doc, 'span');
    this.button = el(doc, 'button', { type: 'button', className: 'choice', attrs: { 'aria-haspopup': 'listbox', 'aria-expanded': 'false' } }, this.text);
    this.button.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
    this.list = el(doc, 'div', { className: 'options', hidden: true, attrs: { role: 'listbox', 'aria-label': label } });
    this.root = el(doc, 'div', {}, this.button, this.list);
    this.button.addEventListener('click', (event) => (this.isOpen ? this.close(!event.detail) : this.open(!event.detail)));
    this.root.addEventListener('keydown', (event) => this.onKey(event));
    // Ушли с клавиатуры дальше по панели – список больше не нужен.
    this.root.addEventListener('focusout', (event) => {
      if (event.relatedTarget && !this.root.contains(event.relatedTarget as Node)) this.close();
    });
  }

  get isOpen(): boolean {
    return !this.list.hidden;
  }

  set(options: Option[], value: string): void {
    this.options = options;
    this.value = value;
    const text = options.find((option) => option.value === value)?.text ?? '';
    this.text.textContent = text;
    this.button.setAttribute('aria-label', `${this.list.getAttribute('aria-label')}: ${text}`);
    if (this.isOpen) this.draw();
  }

  private draw(): void {
    const key = JSON.stringify([this.options, this.value]);
    if (key === this.drawn) return;
    this.drawn = key;
    this.list.replaceChildren(
      ...this.options.map(({ value, text }) => {
        const item = el(this.doc, 'button', { type: 'button', textContent: text, tabIndex: -1, attrs: { role: 'option', 'aria-selected': String(value === this.value) } });
        item.addEventListener('click', (event) => {
          this.close(!event.detail);
          this.onChange(value);
        });
        return item;
      }),
    );
  }

  /** @param byKeys открыли с клавиатуры: дальше стрелки ходят по списку. */
  private open(byKeys: boolean): void {
    this.draw();
    this.list.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    const at = this.button.getBoundingClientRect();
    const height = Math.min(this.list.scrollHeight, HEIGHT);
    const below = (this.doc.defaultView?.innerHeight ?? 0) - EDGE - at.bottom - GAP;
    const above = at.top - GAP - EDGE;
    const down = below >= height || below >= above;
    const shown = Math.min(height, down ? below : above);
    const { style } = this.list;
    style.maxHeight = `${shown}px`;
    style.minWidth = `${at.width}px`;
    style.left = `${at.right - Math.max(at.width, this.list.offsetWidth)}px`;
    style.top = `${down ? at.bottom + GAP : at.top - GAP - shown}px`;
    const current = this.list.querySelector<HTMLElement>('[aria-selected="true"]');
    if (current) this.list.scrollTop = current.offsetTop - shown / 2 + current.offsetHeight / 2;
    if (byKeys) (current ?? (this.list.firstElementChild as HTMLElement | null))?.focus({ preventScroll: true });
  }

  /** @param back вернуть фокус на кнопку; мышью – отпустить, чтобы пробел снова ставил на паузу. */
  close(back = false): void {
    if (!this.isOpen) return;
    this.list.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    if (back) this.button.focus();
    else this.button.blur();
  }

  private onKey(event: KeyboardEvent): void {
    const { key } = event;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    // Стрелками плеер мотает видео и меняет громкость.
    event.stopPropagation();
    if (!this.isOpen) {
      this.open(true);
      return;
    }
    const items = Array.from(this.list.children) as HTMLElement[];
    const now = items.findIndex((item) => item.matches(':focus'));
    const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 : now + (key === 'ArrowDown' ? 1 : -1);
    items[Math.max(0, Math.min(items.length - 1, next))]?.focus();
  }
}
