/**
 * Где работать без спроса. Название со страницы уходит в каталог аниме, поэтому сами включаемся
 * только там, где явно смотрят аниме; на остальных сайтах решает зритель – в окошке расширения.
 */
import type { Settings } from '../shared/settings';

/** Сайты с аниме, в имени которых слова «anime» нет. */
const KNOWN = /(?:^|\.)(?:jut|yani|aniliberty|crunchyroll|hidive|hianimez?|zoro\w*|kaido|kickassanime|gogo\w*|9ani\w*|dreamerscast|sameband|shikimori|shiki)\./;
const NAMED = /ani(?:me|wa|lib|go|watch|dub|star|sub|vost|joy|media|crunch|kai|pahe|suge|world|flv|zone|nexus|heaven|unity|stream)|(?:^|[.-])ani[.-]/;
/** Плеер Netflix ломается от чужой перемотки, а на YouTube аниме – редкость. */
const NEVER = /(?:^|\.)(?:netflix\.com|youtube\.com|youtube-nocookie\.com)$/;
const WORD = /(?<!\p{L})(?:аниме|anime|アニメ)(?!\p{L})/iu;

/** «/anime/aoashi/…»: раздел с аниме на сайте, где есть и другое. */
const SECTION = /^\/(?:[a-z]{2}\/)?(?:watch\/)?animes?[/-]/i;

export function siteOn(settings: Settings, host: string, words: string, path = ''): boolean {
  if (/(?:^|\.)netflix\.com$/.test(host)) return false;
  const chosen = settings.sites[host];
  if (chosen !== undefined) return chosen;
  if (NEVER.test(host)) return false;
  return KNOWN.test(`${host}.`) || NAMED.test(host) || WORD.test(words) || SECTION.test(path);
}
