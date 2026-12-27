/**
 * Как на странице открыть соседнюю серию. У сайтов это список номеров, ссылки «5 серия»,
 * выпадающий список внутри плеера или кнопка «Следующая серия» – пробуем всё, начиная с того,
 * где номер серии виден и ошибиться нельзя.
 */
import { fromUrl, parseMarks, seriesPath } from '../shared/episode';
import { CHOSEN, clean, LIST, sideList } from './page-info';

export type Step = 1 | -1;
export type StepBy = 'number' | 'words';

const NEXT = /^\W*(?:следующ(?:ая|ий|ую)\s+(?:серия|серию|эпизод)|next\s+(?:episode|ep\.?)|n(?:ä|ae)chste\s+(?:folge|episode)|(?:siguiente|pr[oó]ximo)\s+(?:episodio|epis[oó]dio|cap[ií]tulo)|(?:prossim|successiv)o\s+episodio|[eé]pisode\s+suivant|次の?(?:話|エピソード))\W*$/iu;
const PREVIOUS = /^\W*(?:предыдущ(?:ая|ий|ую)\s+(?:серия|серию|эпизод)|prev(?:ious)?\s+(?:episode|ep\.?)|(?:vorherige|letzte)\s+(?:folge|episode)|anterior\s+(?:episodio|epis[oó]dio|cap[ií]tulo)|(?:episodio|epis[oó]dio|cap[ií]tulo)\s+(?:anterior|precedente)|[eé]pisode\s+pr[eé]c[eé]dent|前の?(?:話|エピソード))\W*$/iu;

const EPISODE = /^(?:(\d{1,4})(?:-?я)?\s*(?:серия|эпизод|episode)|(?:серия|эпизод|episode|episodio|epis[oó]dio|folge|cap[ií]tulo|ep\.?)\s*(\d{1,4}))$/iu;

/** Номер серии, которую открывает этот элемент. */
function numberOf(element: Element): number | null {
  for (const name of ['data-number', 'data-episode-number', 'data-num', 'data-ep']) {
    const value = element.getAttribute(name);
    if (value && /^\d{1,4}(?:\.5)?$/.test(value)) return Number(value);
  }
  const text = clean(element.textContent);
  if (!text || text.length > 90) return null;
  const lead = /^#?\s*(\d{1,4}(?:\.5)?)(?:$|[\s.:—–-]+(?!\d))/.exec(text)?.[1];
  return lead ? Number(lead) : parseMarks(text).episode;
}

/** Соседняя из имеющихся: после 11 бывает и 11.5, и сразу 12. */
export function neighbour(numbers: number[], current: number, step: Step): number | null {
  const near = numbers.filter((value) => (step > 0 ? value > current && value <= current + 1 : value < current && value >= current - 1));
  return near.length ? (step > 0 ? Math.min(...near) : Math.max(...near)) : null;
}

const usable = (element: Element): boolean =>
  !(element as HTMLButtonElement).disabled && element.getAttribute('aria-disabled') !== 'true' && !/(?:^|[\s_-])(?:disabled|locked)(?=$|[\s_-])/i.test(element.getAttribute('class') ?? '');

function fromSelect(doc: Document, current: number, step: Step): (() => void) | null {
  for (const select of Array.from(doc.querySelectorAll('select')).slice(0, 12)) {
    const options = Array.from(select.options);
    const worded = options.some((option) => /сери[яи]|эпизод|episode/i.test(option.text));
    if (!worded && !select.closest(LIST)) continue;
    const numbers = options.map((option) => numberOf(option));
    // Выбрана та серия, что идёт, – значит, это список серий, а не сезонов.
    if (numbers[select.selectedIndex] !== current) continue;
    const target = neighbour(numbers.filter((value): value is number => value !== null), current, step);
    const index = numbers.indexOf(target);
    if (target === null || index < 0) continue;
    return () => {
      select.selectedIndex = index;
      for (const type of ['input', 'change']) select.dispatchEvent(new Event(type, { bubbles: true }));
    };
  }
  return null;
}

/** Списков бывает несколько, для каждого плеера свой: рабочий видно, и серия, что идёт, в нём подсвечена. */
function trust(item: Element): number {
  const chosen = [item, item.parentElement, item.firstElementChild].some((node) => node?.matches(CHOSEN));
  return (chosen ? 2 : 0) + (item.checkVisibility({ visibilityProperty: true }) ? 1 : 0);
}

function fromList(doc: Document, current: number, step: Step): HTMLElement | null {
  // Имя бывает у самой серии, а не у списка: тогда список – её родитель.
  const lists = new Set(Array.from(doc.querySelectorAll(LIST)).slice(0, 200).flatMap((list) => (list.parentElement ? [list, list.parentElement] : [list])));
  lists.delete(doc.body);
  let best: { item: HTMLElement; score: number } | null = null;
  for (const list of [...lists].slice(0, 120)) {
    const items = new Map<number, HTMLElement>();
    const found = list.querySelectorAll<HTMLElement>('a, button, li, option, [role="button"], [onclick], [data-number], [data-episode], div, span');
    if (found.length > 12_000) continue;
    for (const item of Array.from(found)) {
      if (item.childElementCount > 6 || item.tagName === 'OPTION' || sideList(item)) continue;
      const value = numberOf(item);
      // Внешний элемент идёт первым: он и нажимается.
      if (value !== null && !items.has(value)) items.set(value, item);
    }
    const here = items.get(current);
    const target = here ? neighbour([...items.keys()], current, step) : null;
    const item = target === null ? undefined : items.get(target);
    if (!here || !item || !usable(item)) continue;
    const score = trust(here);
    if (!best || score > best.score) best = { item, score };
  }
  const item = best?.item;
  return item ? (item.closest<HTMLElement>('a, button, [role="button"], [onclick]') ?? item.querySelector<HTMLElement>('a, button, [role="button"]') ?? item) : null;
}

/** «5 серия» и «Эпизод 5» – понятно и без имени класса. */
function fromWords(doc: Document, current: number, step: Step): HTMLElement | null {
  const items = new Map<number, HTMLElement>();
  for (const item of Array.from(doc.querySelectorAll<HTMLElement>('a[href], button, [role="button"], [onclick], li, pjsdiv')).slice(0, 4000)) {
    // Список внутри Playerjs: «25:40 Серия 01», длительность вплотную к названию. Подпись там щелчков не ловит, ловит плашка вокруг.
    if (item.childElementCount > 5 || item.style.pointerEvents === 'none') continue;
    const text = clean(item.textContent).replace(/^(?:\d{1,2}:)?\d{1,2}:\d{2}\s*/, '');
    const value = text.length < 24 ? EPISODE.exec(text) : null;
    if (value && !items.has(Number(value[1] ?? value[2]))) items.set(Number(value[1] ?? value[2]), item);
  }
  const target = items.has(current) ? neighbour([...items.keys()], current, step) : null;
  const item = target === null ? undefined : items.get(target);
  return item && usable(item) ? item : null;
}

function fromLinks(doc: Document, current: number, step: Step): HTMLElement | null {
  const { href, hostname } = doc.location;
  const here = fromUrl(href);
  const series = seriesPath(href);
  if (here.episode !== current || !series) return null;
  const links = new Map<number, HTMLElement>();
  for (const link of Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]')).slice(0, 2500)) {
    if (link.hostname !== hostname) continue;
    const there = fromUrl(link.href);
    if (there.episode === null || there.season !== here.season || links.has(there.episode) || seriesPath(link.href) !== series) continue;
    links.set(there.episode, link);
  }
  const target = neighbour([...links.keys()], current, step);
  return target === null ? null : (links.get(target) ?? null);
}

function fromButtons(doc: Document, step: Step): HTMLElement | null {
  const words = step > 0 ? NEXT : PREVIOUS;
  for (const button of Array.from(doc.querySelectorAll<HTMLElement>('a[href], button, [role="button"], [onclick]')).slice(0, 2500)) {
    if (button.childElementCount > 6 || !usable(button)) continue;
    if ([button.textContent, button.getAttribute('aria-label'), button.title].some((text) => text && text.length < 60 && words.test(clean(text)))) return button;
  }
  return null;
}

const ICON = {
  next: '[class*="next-ep" i], [class*="nextep" i], [class*="ep-next" i], [class*="skip-forward" i], [class*="track-next" i], [class*="skip-next" i], [class*="skip_next" i]',
  previous: '[class*="prev-ep" i], [class*="previous-ep" i], [class*="prevep" i], [class*="ep-prev" i], [class*="skip-back" i], [class*="track-prev" i], [class*="skip-prev" i], [class*="skip_prev" i]',
};
/** Перемотка и пропуск заставки рисуются похоже. */
const SEEK = /\d\s*(?:с|сек\S*|s|sec\S*)?$|секунд|second|intro|outro|opening|ending|опенинг|эндинг|заставк/iu;

/** Значок «дальше» без слов: подписан он бывает названием серии. Верим ему только в самом плеере: такие же стрелки у каруселей. */
function fromIcons(doc: Document, step: Step): HTMLElement | null {
  for (const icon of Array.from(doc.querySelectorAll(step > 0 ? ICON.next : ICON.previous)).slice(0, 40)) {
    const button = icon.closest<HTMLElement>('button, a[href], [role="button"]') ?? icon.querySelector<HTMLElement>('button, a[href], [role="button"]');
    if (!button || !usable(button)) continue;
    if ([button.textContent, button.getAttribute('aria-label'), button.title].some((text) => text && SEEK.test(clean(text)))) continue;
    let around: Element | null = button;
    for (let up = 0; up < 10 && around && around !== doc.body && !around.querySelector('video'); up += 1) around = around.parentElement;
    if (around && around !== doc.body && around.querySelector('video')) return button;
  }
  return null;
}

/**
 * Что сделать, чтобы открылась соседняя серия; null – такой нет или её не видно.
 * @param by 'number' – там, где виден номер серии, 'words' – кнопкой «Следующая серия».
 */
export function findStep(doc: Document, current: number, step: Step, by: StepBy): (() => void) | null {
  const chosen = by === 'number' ? fromSelect(doc, current, step) : null;
  if (chosen) return chosen;
  const element = by === 'words' ? (fromButtons(doc, step) ?? fromIcons(doc, step)) : (fromList(doc, current, step) ?? fromLinks(doc, current, step) ?? fromWords(doc, current, step));
  if (!element) return null;
  return () => {
    // В новой вкладке марафона не вышло бы.
    if (element instanceof HTMLAnchorElement && element.target === '_blank') doc.location.assign(element.href);
    else element.click();
  };
}
