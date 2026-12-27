/**
 * Многие плееры сами помнят, где остановились: Kodik спрашивает «Продолжить просмотр», другие молча перематывают.
 * Двое за рулём – это прыжки туда-сюда, поэтому здесь видно, взялся ли за это сам плеер.
 */
const ASKS = /^(?:продолжить(?: просмотр)?(?: с .{1,12})?|вы остановились.{0,40}|resume(?: watching| playback| from .{1,12})?|continue watching(?: from .{1,12})?)[?.…]?$/iu;

/** Плеер предлагает продолжить с того места, которое помнит он. */
export function asksToResume(doc: Document): boolean {
  // На самой странице «Продолжить просмотр» бывает и списком других аниме: верим только тому, что внутри плеера.
  const inPlayer = (element: Element): boolean => {
    if (doc.defaultView !== doc.defaultView?.top) return true;
    let around: Element | null = element;
    for (let up = 0; up < 8 && around && around !== doc.body; up += 1, around = around.parentElement) if (around.querySelector('video')) return true;
    return false;
  };
  return Array.from(doc.querySelectorAll<HTMLElement>('button, a, [role="button"], [class*="resume" i], [class*="continue" i]'))
    .slice(0, 400)
    .some((element) => ASKS.test((element.textContent ?? '').replace(/\s+/g, ' ').trim()) && element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && inPlayer(element));
}

const COUNTS = /(?:следующ\p{L}+\s+(?:сери|эпизод)|next\s+(?:episode|ep\b|up)|up\s+next|autoplay|автопереход).{0,40}?\b\d{1,2}\b/iu;

/** Плеер сам отсчитывает секунды до следующей серии. */
export function countsDown(doc: Document): boolean {
  return Array.from(doc.querySelectorAll<HTMLElement>('div, span, p, button, a'))
    .slice(0, 4000)
    .some((element) => {
      if (element.childElementCount > 4) return false;
      const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
      // «Следующая серия 5» в списке под плеером – это номер, а не секунды: отсчёт говорит «через», «in» или «сек».
      return text.length < 80 && COUNTS.test(text) && /через|\bin\b|сек|sec|\d\s*[sс]\b/iu.test(text) && element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    });
}
