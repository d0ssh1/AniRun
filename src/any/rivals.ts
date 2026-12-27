/** Что ещё лежит поверх серии: реклама, под которой нас быть не должно, и такая же кнопка самого плеера. */
import { rootOf } from './roots';

/** Поверх серии идёт рекламный ролик: своё видео или чужой фрейм во весь плеер. */
export function covered(video: HTMLVideoElement): boolean {
  const area = video.getBoundingClientRect();
  if (area.width < 50) return true;
  const over = [document, rootOf(video)].flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>('video, iframe')));
  return over.some((element) => {
    if (element === video || (element instanceof HTMLVideoElement && element.paused)) return false;
    const box = element.getBoundingClientRect();
    const width = Math.min(box.right, area.right) - Math.max(box.left, area.left);
    const height = Math.min(box.bottom, area.bottom) - Math.max(box.top, area.top);
    if (width < area.width * 0.6 || height < area.height * 0.6) return false;
    // Пустые прозрачные фреймы плееры тоже кладут сверху: реклама та, что и правда закрывает середину.
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || Number(style.opacity) < 0.3) return false;
    const [x, y] = [area.left + area.width / 2, area.top + area.height / 2];
    const stack = rootOf(element).elementsFromPoint(x, y);
    return stack.includes(element) && (!stack.includes(video) || stack.indexOf(element) < stack.indexOf(video));
  });
}

/** Своя «Следующая серия» плеера – та же кнопка второй раз. */
const NEXT = /^(?:следующ(?:ая|ий)\s+(?:серия|эпизод)|next\s+(?:episode|ep\.?)|дальше)$/iu;
const SKIP = /^(?:skip|пропустить|überspringen|saltar|omitir|pular|passer|salta)(?:\s+(?:the\s+)?(?:intro|outro|op|ed|opening|ending|credits|opening song|опенинг|эндинг|заставку|титры|вступление|introducción|abertura|encerramento|générique))?$/iu;

/** Кнопки пропуска самого плеера: пока видна наша, две одинаковые рядом ни к чему. */
export class Rivals {
  private hidden = new Map<HTMLElement, string>();

  hide(video: HTMLVideoElement, area: DOMRect): void {
    for (const element of Array.from(rootOf(video).querySelectorAll<HTMLElement>('button, a, [role="button"], [class*="skip" i], [class*="next" i]')).slice(0, 400)) {
      const text = (element.innerText ?? '').replace(/\s+/g, ' ').trim();
      if (this.hidden.has(element) || !(SKIP.test(text) || NEXT.test(text))) continue;
      const box = element.getBoundingClientRect();
      if (box.width < 20 || box.width > area.width / 2 || box.top < area.top + area.height / 3 || box.bottom > area.bottom + 5) continue;
      this.hidden.set(element, element.style.visibility);
      element.style.visibility = 'hidden';
    }
  }

  show(): void {
    for (const [element, before] of this.hidden) element.style.visibility = before;
    this.hidden.clear();
  }
}
