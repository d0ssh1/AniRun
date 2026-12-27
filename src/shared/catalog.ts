/** Какое аниме из ответа каталога открыто на странице. */
import { parseMarks, plainTitle, seasonOf, similarity } from './episode';

/** Строка поиска Shikimori. Номер там тот же, что на MyAnimeList. */
export interface CatalogAnime {
  id: number;
  name: string;
  russian?: string | null;
  /** Английское: ромадзи на западных сайтах почти не пишут. */
  english?: string | null;
  synonyms?: string[];
  kind?: string | null;
  /** 0 – ещё неизвестно. */
  episodes?: number;
  episodes_aired?: number;
}

const SURE = 0.85;
const CLOSE = 0.62;
/** Даже точное название с чужим сезоном не проходит: метки были бы от другой серии. */
const WRONG_SEASON = 0.4;

/** Название без пометок сезона: сезон сравнивается отдельно. */
export function bare(title: string): string {
  const rest = parseMarks(title).rest.replace(/¦/g, ' ').replace(/\s(?:ii|iii|iv|v|vi|[2-9])$/i, '');
  return rest.replace(/\s+/g, ' ').trim() || title;
}

export function pickAnime(list: CatalogAnime[], titles: string[], season: number | null, episode: number | null): { anime: CatalogAnime; sure: boolean } | null {
  let best: { anime: CatalogAnime; score: number } | null = null;
  for (const anime of list) {
    const main = [anime.name, anime.russian ?? '', anime.english ?? ''].filter(Boolean);
    const names = [...main, ...(anime.synonyms ?? []).slice(0, 12)];
    const own = Math.max(...names.map(seasonOf));
    let score = 0;
    titles.slice(0, 5).forEach((title, order) => {
      const wanted = season ?? seasonOf(title);
      for (const [place, name] of names.entries()) {
        const whole = plainTitle(title) === plainTitle(name);
        const alike = whole ? 1 : similarity(bare(title), bare(name));
        score = Math.max(score, alike - order * 0.02 - (place < main.length ? 0 : 0.03) - (whole && season === null ? 0 : own === wanted ? 0 : WRONG_SEASON));
      }
    });
    if (!/^(?:tv|ona)/.test(anime.kind ?? 'tv')) score -= 0.12;
    // Серии с таким номером в этом сезоне нет: либо другой сезон, либо счёт сквозной.
    const total = anime.episodes || 0;
    if (episode !== null && total > 0 && episode > total) score -= WRONG_SEASON;
    if (!best || score > best.score) best = { anime, score };
  }
  return best && best.score >= CLOSE ? { anime: best.anime, sure: best.score >= SURE } : null;
}
