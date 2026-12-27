/** Верхняя страница: отвечает плееру, что на ней открыто, и листает серии. */
import type { TopAsk, TopPage } from '../shared/messages';
import { loadSettings } from '../shared/settings';
import { pageInfo } from './page-info';
import { siteOn } from './sites';
import { findStep } from './steps';

export const siteHost = (): string => location.hostname.replace(/^www\./, '').toLowerCase();

export async function answerTop(ask: TopAsk): Promise<TopPage | boolean> {
  if (ask.do === 'page') {
    const info = pageInfo();
    const about = document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ?? '';
    const words = [...info.titles, about].join(' ');
    return { info, host: siteHost(), on: siteOn(await loadSettings(), siteHost(), words, location.pathname) };
  }
  const go = findStep(document, ask.episode, ask.step, ask.by);
  if (go && ask.do === 'open') go();
  return go !== null;
}
