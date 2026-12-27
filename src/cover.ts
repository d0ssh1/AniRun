/** Закрыть плеер занавесом, пока грузится, и отметить на полосе, докуда досмотрено. */
import { raiseCurtain, setCurtain } from './player/curtain';
import { alive, loadMemory, resumeAt } from './shared/settings';
import { here } from './site/anime365';

export async function cover(frame: HTMLIFrameElement): Promise<void> {
  const where = here();
  const host = where && raiseCurtain(frame);
  if (!host || !alive()) return;
  const seen = (await loadMemory(where.seriesId)).seen[where.episodeId];
  if (seen) setCurtain(host, resumeAt(seen) / seen.duration);
}
