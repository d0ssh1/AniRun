/** Спросить у самого плеера, где опенинг: в его скриптах, в его ответах сервера, на странице серии. */
import { marksFrom, spansInJson, spansInScript } from '../shared/own-marks';
import type { Mark } from '../shared/marks';

/** Ответы, где бывают метки. Всё остальное – видео, картинки, счётчики – не трогаем. */
const LIKELY = /source|skip|intro|opening|episode|stream|player|playlist|video|info/i;
const NEVER = /\.(?:ts|m4s|mp4|m3u8|mpd|webm|aac|jpe?g|png|webp|gif|svg|ico|vtt|srt|ass|key|js|css|woff2?)(?:$|\?)|\/cdn-cgi\/|metrika|analytics|collect|log|watched|history|progress/i;
const MOST = 4;

/** Память браузера о загрузках кончается на первых же сотнях кусков видео, поэтому нужное записываем сами. */
const heard: Array<{ url: string; at: number }> = [];
let hearing = false;
function listen(): void {
  if (hearing) return;
  hearing = true;
  const note = (entries: PerformanceEntryList): void => {
    for (const { initiatorType, name, startTime } of entries as PerformanceResourceTiming[]) {
      if (!/^(?:fetch|xmlhttprequest)$/.test(initiatorType) || !name.startsWith(`${location.origin}/`)) continue;
      const path = name.slice(location.origin.length);
      if (LIKELY.test(path) && !NEVER.test(path) && !heard.some(({ url }) => url === name)) heard.push({ url: name, at: startTime });
    }
  };
  note(performance.getEntriesByType('resource'));
  new PerformanceObserver((list) => note(list.getEntries())).observe({ type: 'resource' });
}

async function read(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const size = Number(response.headers.get('content-length') ?? 0);
  return response.ok && size < 2_000_000 ? response.text() : '';
}

const scripts = (doc: Document): string =>
  Array.from(doc.scripts, (script) => (script.src ? '' : (script.textContent ?? '')))
    .filter((text) => text.length < 400_000)
    .join('\n');

/** Kodik меняет серию, не обновляя скрипт на странице: метки новой лежат на её собственной. */
async function fromKodik(): Promise<string | null> {
  const chosen = Array.from(document.querySelectorAll<HTMLOptionElement>('option[data-id][data-hash]')).find((option) => option.selected && /сери|эпизод/i.test(option.dataset['title'] ?? option.text));
  const { id, hash } = chosen?.dataset ?? {};
  if (!id || !hash || !/^\/(?:serial|season|seria)\//.test(location.pathname)) return null;
  return read(`/seria/${id}/${hash}/720p`);
}

/** AniLiberty: номер серии стоит в адресе страницы, а метки – в открытых данных о ней. */
async function fromLiberty(): Promise<string | null> {
  const id = /\/episode\/([\da-f-]{36})/.exec(location.pathname)?.[1];
  if (!id || !/(?:^|\.)(?:aniliberty|anilibria)\./.test(location.hostname)) return null;
  return read(`/api/v1/anime/releases/episodes/${id}`);
}

function parse(text: string): ReturnType<typeof spansInJson> {
  try {
    return spansInJson(JSON.parse(text));
  } catch {
    return spansInScript(text);
  }
}

/** Плеер свои данные уже скачал; прочесть их со стороны нельзя, зато можно спросить ещё раз по тому же адресу. */
const answers = (since: number): string[] =>
  heard
    .filter(({ at }) => at >= since)
    .map(({ url }) => url)
    // Последние – про то, что играет сейчас.
    .slice(-MOST)
    .reverse();

/** @param since с какого момента (performance.now) плеер занят этой серией. */
export async function askPlayer(duration: number, since: number): Promise<Mark[]> {
  listen();
  for (const own of [fromKodik, fromLiberty]) {
    const text = await own().catch(() => null);
    // Свою серию он назвал сам: метки со страницы были бы от другой.
    if (text) return marksFrom(parse(text), duration);
  }
  const inPage = marksFrom(spansInScript(scripts(document)), duration);
  if (inPage.length && since === 0) return inPage;
  for (const url of answers(since)) {
    const marks = marksFrom(parse(await read(url).catch(() => '')), duration);
    if (marks.length) return marks;
  }
  return since === 0 ? inPage : [];
}
