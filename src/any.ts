/**
 * Любой сайт с аниме. Скрипт стоит во всех фреймах и молчит, пока не увидит длинное видео.
 * Фрейм с видео – главный: узнаёт серию (спрашивая и страницу вокруг) и ведёт её.
 */
import { enterFilm, filmLost, filmOn, leaveFilm, playerBox } from './any/film';
import { asksToResume } from './any/own-place';
import { pageInfo } from './any/page-info';
import { Session, type Playing, type Travel } from './any/session';
import { roots } from './any/roots';
import { findStep } from './any/steps';
import { answerTop, siteHost } from './any/top';
import { identify, seriesPath, siteOf } from './shared/episode';
import { STATUS_MESSAGE, type FilmNotice, type FindRequest, type FoundAnime, type GoNotice, type Pending, type Status, type TabRequest, type TopAsk, type TopPage, type TopRequest } from './shared/messages';
import { alive, loadMemory, loadSettings, onForgotten, onSettings } from './shared/settings';

const TOP = window === window.top;
const TICK_MS = 1000;
/** Короче – реклама, трейлер или ролик, а не серия. */
const MIN_S = 180;
/** Позже кнопку запуска уже не ищем. */
const NUDGE_MS = 30_000;
/** Страница обновляет подсветку серии не сразу после видео: перечитываем её ещё несколько раз. */
const REREAD_MS = [0, 1500, 4000, 10_000];
/** Большие кнопки запуска: без них у некоторых плееров и видео на странице нет. */
const PLAY = '.vjs-big-play-button, .jw-display-icon-display, .plyr__control--overlaid, .play_button, .art-control-play, [class*="big-play" i], [class*="play-overlay" i]';

let session: Session | null = null;
/** Видео, которым уже занимаемся: другое видео или другая страница – разбираемся заново. */
let sign: { src: string; duration: number; href: string } | null = null;
let round = 0;
/** Когда плеер взялся за это видео и за прежнее: что он скачал раньше прежнего – не про эту серию. */
let took = { src: '', at: 0, since: 0 };
let page: TopPage | null = null;
let filmKey: string | null = null;
let nudged = false;
let nudgeUntil = NUDGE_MS;
/** Серию сменили мы, а страница осталась прежней. */
let movedHere = false;
/** До начала серии плеер предлагал продолжить с места, которое помнит сам. */
let ownPlace = false;
/** Плеер во фрейме спрашивал о странице: значит, он есть. */
let asked = false;

const send = async <T>(message: TopRequest | TabRequest | FindRequest): Promise<T | null> => {
  try {
    return ((await chrome.runtime.sendMessage(message)) as T | undefined) ?? null;
  } catch {
    return null;
  }
};
const askTop = async <T>(ask: TopAsk): Promise<T | null> => (TOP ? ((await answerTop(ask)) as T) : send<T>({ type: 'anirun:top', ask }));

let looks = 0;
let known: Array<Document | ShadowRoot> = [];
/** Первую минуту смотрим каждую секунду, потом – раз в пять. */
function hidden(): Array<Document | ShadowRoot> {
  looks += 1;
  if (looks < 60 || looks % 5 === 0) known = roots().slice(1);
  return known;
}

/** Ролик сбоку страницы: реклама и анонсы тоже бывают длинными, но серию в таком окошке не смотрят. */
const isAside = (width: number): boolean => width < 420 && width < window.outerWidth * 0.4;

function longest(videos: Iterable<HTMLVideoElement>): HTMLVideoElement | null {
  let best: HTMLVideoElement | null = null;
  let size = 60_000;
  for (const video of videos) {
    if (!(video.duration >= MIN_S) || !Number.isFinite(video.duration)) continue;
    const { width, height } = video.getBoundingClientRect();
    if (width * height <= size || isAside(width)) continue;
    best = video;
    size = width * height;
  }
  return best;
}

/** Своими тегами видео прячут редко, а обход страницы не бесплатный: ищем там, только если снаружи серии нет. */
const mainVideo = (): HTMLVideoElement | null =>
  longest(Array.from(document.getElementsByTagName('video'))) ?? longest(hidden().flatMap((root) => Array.from(root.querySelectorAll('video'))));

/* ----------------------------------- переходы ----------------------------------- */

/**
 * Номер в списке надёжнее кнопки «Следующая серия»: плеер по своей кнопке меняет видео, а страница об этом не знает.
 * Среди равных первым идёт сам плеер: он меняет серию, не трогая страницу.
 */
async function step(todo: 'look' | 'open', episode: number, to: 1 | -1): Promise<boolean> {
  if (await stepNow(todo, episode, to)) return true;
  // Кнопка в самом плеере бывает на странице, только пока видна его панель: показываем панель, как от движения мыши.
  const src = session?.video.currentSrc ?? '';
  const known = woken.src === src;
  if (todo === 'look' && known && woken.tries >= WAKES) return to === 1 && woken.found;
  woken = { src, tries: known ? woken.tries + 1 : 1, found: known && woken.found };
  if (!wake()) return false;
  await new Promise((resolve) => setTimeout(resolve, 250));
  const found = await stepNow(todo, episode, to);
  if (to === 1 && found) woken = { src, tries: WAKES, found };
  return found;
}

const WAKES = 3;
/** Нашлась ли кнопка после показа панели: ради проверки мелькать ею всю серию незачем. */
let woken = { src: '', tries: 0, found: false };

function wake(): boolean {
  const video = session?.video;
  if (!video) return false;
  const { left, top, width, height } = video.getBoundingClientRect();
  const at = { clientX: left + width / 2, clientY: top + height / 2, bubbles: true, composed: true };
  const root = video.getRootNode() as Document | ShadowRoot;
  const target = root.elementFromPoint(at.clientX, at.clientY) ?? video;
  // Поверх лежит чужой фрейм – его не разбудить.
  if (target.localName === 'iframe') return false;
  for (const shift of [0, 6]) {
    target.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + shift, pointerType: 'mouse' }));
    target.dispatchEvent(new MouseEvent('mousemove', { ...at, clientX: at.clientX + shift }));
  }
  return true;
}

async function stepNow(todo: 'look' | 'open', episode: number, to: 1 | -1): Promise<boolean> {
  for (const by of ['number', 'words'] as const) {
    // Кнопка «дальше» шагает от той серии, что сейчас: сайт мог перейти сам, пока мы собирались.
    if (by === 'words' && todo === 'open' && (await alreadyAt(episode + to))) return true;
    const own = findStep(document, episode, to, by);
    if (own) {
      if (todo === 'open') own();
      return true;
    }
    // Страница, уходя, может и не успеть ответить: отказ – только явное «нет».
    const top = TOP ? false : await askTop<boolean>({ do: todo, episode, step: to, by });
    if (top || (top === null && todo === 'open')) return true;
  }
  return false;
}

/** Страница или плеер уже показывают эту серию. */
async function alreadyAt(episode: number): Promise<boolean> {
  const now = await askTop<TopPage>({ do: 'page' });
  return Boolean(now?.info) && identify(TOP ? { top: now!.info } : { top: now!.info, frame: pageInfo() }).episode === episode;
}

const travel: Travel = {
  look: (episode, to) => step('look', episode, to),
  async open(episode, to, why) {
    // Страница сейчас покажет новую серию, а видео ещё старое: не перечитываем её.
    round += 1;
    // Сайт может сменить серию без загрузки страницы: ждать запуска начинаем заново.
    nudged = false;
    movedHere = true;
    nudgeUntil = performance.now() + NUDGE_MS;
    const full = document.fullscreenElement !== null || filmKey !== null;
    await send({ type: 'anirun:leaving', pending: { why, full, from: episode, to: episode + to } });
    return step('open', episode, to);
  },
};

/** Серию открыли мы: значит, продолжаем её играть, а полный экран возвращаем. */
async function arrive(video: HTMLVideoElement): Promise<Pending | null> {
  const pending = await send<Pending>({ type: 'anirun:arrived' });
  if (pending?.full && !document.fullscreenElement) {
    await send({ type: 'anirun:film', on: true });
    if (TOP) enterFilm(playerBox(video));
    // Ключ до страницы вокруг доходит своим путём – просим несколько раз.
    else for (const delay of [0, 300, 1000]) setTimeout(() => filmKey && window.parent.postMessage({ anirun: filmKey }, '*'), delay);
  }
  return pending;
}

/** Кнопка запуска без узнаваемого имени: плеер стоит с пустым видео и ждёт щелчка по середине. */
function middle(): HTMLElement | null {
  if (performance.now() < 3000) return null;
  for (const root of [document, ...known]) {
    for (const video of Array.from(root.querySelectorAll('video'))) {
      if (!video.paused || video.duration > 0) continue;
      let box = video.getBoundingClientRect();
      // До запуска видео бывает нулевого размера: во фрейме плеера середина и так известна.
      if (box.width < 200 && !TOP) box = new DOMRect(0, 0, window.innerWidth, window.innerHeight);
      if (box.width < 200 || isAside(box.width)) continue;
      const top = root.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      // Ссылка поверх плеера – реклама, фрейм разберётся сам.
      if (top instanceof HTMLElement && !top.closest('a[href]') && top.localName !== 'iframe') return top;
    }
  }
  return null;
}

/** «Смотреть» на обложке серии: видео под ней ещё не загружено. */
function worded(): HTMLElement | null {
  if (!document.querySelector('video')) return null;
  return Array.from(document.querySelectorAll<HTMLElement>('button')).find((button) => /^(?:смотреть|воспроизвести|play|watch(?: now)?)$/i.test((button.textContent ?? '').trim()) && button.checkVisibility()) ?? null;
}

/** Плеер ждёт первого нажатия, а серию открыли мы: нажимаем за зрителя. */
async function nudge(): Promise<void> {
  if (nudged || performance.now() > nudgeUntil) return;
  const button = [document, ...known].map((root) => root.querySelector<HTMLElement>(PLAY)).find(Boolean) ?? worded() ?? middle();
  if (!button) return;
  nudged = true;
  if (movedHere || (await send<Pending>({ type: 'anirun:arrived', keep: true }))) button.click();
}

/** Серию открыли мы, а плеер на новой странице ниже экрана: многие и не грузятся, пока до них не долистают. */
async function showPlayer(): Promise<void> {
  const pending = await send<Pending>({ type: 'anirun:arrived', keep: true });
  if (!pending || pending.full) return;
  for (let tries = 0; tries < 20 && window.scrollY < 50; tries += 1) {
    const sized = Array.from(document.querySelectorAll<HTMLElement>('iframe, video')).map((element) => ({ element, box: element.getBoundingClientRect() }));
    const [player] = sized
      .filter(({ box }) => box.height > 200 && !isAside(box.width) && box.width / box.height < 3)
      .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
    if (player) {
      if (player.box.top + player.box.height * 0.7 > window.innerHeight) player.element.scrollIntoView({ block: 'center' });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/* ------------------------------------- серия ------------------------------------- */

async function recognize(video: HTMLVideoElement, mine: number): Promise<void> {
  let before = '';
  const moved = await send<Pending>({ type: 'anirun:arrived', keep: true });
  for (const [index, at] of REREAD_MS.entries()) {
    if (index) await new Promise((resolve) => setTimeout(resolve, at - (REREAD_MS[index - 1] ?? 0)));
    if (mine !== round || !video.isConnected) return;
    page = await askTop<TopPage>({ do: 'page' });
    if (mine !== round) return;
    // Страница вокруг ещё грузится: фрейм с плеером часто готов раньше неё.
    if (!page?.on) continue;
    const watched = identify(TOP ? { top: page.info } : { top: page.info, frame: pageInfo() });
    if (watched.episode === null || !watched.titles.length) continue;
    // Плеер сменил серию сам, а страница по-прежнему показывает ту, с которой ушли.
    if (moved && watched.episode === moved.from) watched.episode = moved.to;
    const now = JSON.stringify([watched.titles[0], watched.season, watched.episode]);
    if (now === before) continue;
    const anime = await send<FoundAnime>({ type: 'anirun:find', titles: watched.titles.slice(0, 5), season: watched.season, episode: watched.episode });
    // Не узнали или каталог не ответил – в следующий заход спросим ещё.
    before = anime ? now : '';
    const { info } = page;
    const playing: Playing = {
      // Одно аниме на разных сайтах – одна память; неузнанное или сомнительное помним по адресу.
      key: anime?.sure ? `mal-${anime.malId}` : `${siteOf(info.url)}${seriesPath(info.url) ?? new URL(info.url).pathname}`,
      title: anime?.title ?? watched.titles[0] ?? '',
      episode: watched.episode,
      anime,
    };
    const [settings, memory] = await Promise.all([loadSettings(), loadMemory(playing.key)]);
    if (mine !== round || !video.isConnected) return;
    if (session?.video === video && session.playing.key === playing.key && session.playing.episode === playing.episode) continue;
    const pending = await arrive(video);
    if (mine !== round) return;
    // То же видео, но серия другая: в прошлый раз страница ещё не успела обновиться.
    session?.stop(false);
    session = new Session(video, playing, settings, memory, travel, pending, filmKey !== null, took.since, ownPlace);
    ownPlace = false;
  }
}

function tick(): void {
  if (!alive()) {
    clearInterval(timer);
    round += 1;
    return;
  }
  // Сайт сам сменил плеер, пока он был во весь экран: разворачивать больше нечего.
  if (filmLost()) void send({ type: 'anirun:film', on: false });
  const video = mainVideo();
  if (!video) {
    if (session && !session.video.isConnected) drop();
    ownPlace ||= document.querySelector('video') !== null && asksToResume(document);
    void nudge();
    return;
  }
  const now = { src: video.currentSrc, duration: video.duration, href: location.href };
  // Длина потокового видео уточняется по ходу – несколько секунд не в счёт.
  const same = sign?.src === now.src && sign.href === now.href && Math.abs(sign.duration - now.duration) < 5;
  if (same && (!session || session.video === video)) return;
  sign = now;
  if (took.src !== now.src) took = { src: now.src, at: performance.now(), since: took.at };
  round += 1;
  // Другое видео – прежние метки уже не про него.
  drop();
  void recognize(video, round).catch((error: unknown) => {
    if (alive()) throw error;
  });
}

function drop(): void {
  session?.stop();
  session = null;
}

/* ------------------------------------- связь ------------------------------------- */

chrome.runtime.onMessage.addListener((message: TopRequest | FilmNotice | GoNotice | { type: typeof STATUS_MESSAGE }, _sender, reply: (value: unknown) => void) => {
  if (message.type === 'anirun:go') {
    void session?.go(message.step, 'viewer');
    return false;
  }
  if (message.type === 'anirun:top' && TOP) {
    asked = true;
    void answerTop(message.ask).then(reply);
    return true;
  }
  if (message.type === 'anirun:film-key') {
    filmKey = message.key;
    if (!filmKey) leaveFilm();
    reply(true);
    return false;
  }
  if (message.type !== STATUS_MESSAGE) return false;
  if (session) {
    const status: Status = { ...session.status(), ...(page ? { site: { host: page.host, on: page.on } } : {}) };
    reply(status);
    return false;
  }
  if (!TOP) return false;
  // Плеера во фреймах может и не быть: даём им ответить первыми.
  setTimeout(() => {
    void answerTop({ do: 'page' }).then((answer) => {
      const { on } = answer as TopPage;
      reply({ title: '', line: '', duration: 0, marks: [], site: { host: siteHost(), on } } satisfies Status);
    });
  }, 250);
  return true;
});

/** Вложенный фрейм просит развернуть его. Ключ знает только расширение, странице его не подделать. */
window.addEventListener('message', (event: MessageEvent<{ anirun?: string } | null>) => {
  if (!filmKey || event.data?.anirun !== filmKey) return;
  const frame = roots().flatMap((root) => Array.from(root.querySelectorAll('iframe'))).find((item) => item.contentWindow === event.source);
  if (!frame) return;
  enterFilm(frame);
  if (!TOP) window.parent.postMessage({ anirun: filmKey }, '*');
});

window.addEventListener(
  'keydown',
  (event) => {
    if (event.key === 'Escape' && filmKey && !document.fullscreenElement) {
      event.preventDefault();
      event.stopImmediatePropagation();
      void send({ type: 'anirun:film', on: false });
      return;
    }
    const target = event.composedPath()[0] as Partial<HTMLElement> | undefined;
    if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
    if (target?.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '')) return;
    if (event.code !== 'KeyN' && event.code !== 'KeyP') return;
    // Клавиша могла прийти на страницу или во фрейм вокруг плеера. Есть ли там плеер, точно знает только страница, которую о ней спрашивали.
    if (!session && TOP && !asked) return;
    if (session || TOP) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    const step = event.code === 'KeyN' ? 1 : -1;
    if (session) void session.go(step, 'viewer');
    else void send({ type: 'anirun:go', step });
  },
  true,
);

// Видео уже во весь экран, и зритель жмёт кнопку плеера – он хочет выйти. Браузер на это отвечает по-разному: ошибкой или настоящим полным экраном.
document.addEventListener('fullscreenerror', () => filmKey && void send({ type: 'anirun:film', on: false }));
document.addEventListener('fullscreenchange', () => {
  if (!filmKey || !document.fullscreenElement) return;
  void document.exitFullscreen().catch(() => undefined);
  void send({ type: 'anirun:film', on: false });
});

onForgotten(() => session?.forget());
onSettings((settings) => {
  session?.applySettings(settings);
  // Сайт включили или выключили в окошке.
  if (page && settings.sites[page.host] !== undefined && settings.sites[page.host] !== page.on) {
    drop();
    sign = null;
  }
});
// Из полного экрана вышли клавишей F11.
if (TOP) window.matchMedia('(display-mode: fullscreen)').addEventListener('change', (event) => !event.matches && filmOn() && !document.fullscreenElement && void send({ type: 'anirun:film', on: false }));
if (TOP) void showPlayer();
const timer = setInterval(tick, TICK_MS);
tick();
