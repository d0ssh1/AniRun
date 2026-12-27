/** Самое начало загрузки страницы серии: плеера ещё нет, но место под него уже видно. */
import { cover } from './cover';
import { playerFrame } from './site/anime365';

const observer = new MutationObserver(look);
function look(): void {
  const frame = playerFrame();
  if (!frame) return;
  observer.disconnect();
  void cover(frame);
}
observer.observe(document, { childList: true, subtree: true });
document.addEventListener(
  'DOMContentLoaded',
  () => {
    // Короткую страницу браузер разбирает одним куском, и наблюдатель может не успеть. Если успел – занавес уже висит.
    look();
    observer.disconnect();
  },
  { once: true },
);
look();
