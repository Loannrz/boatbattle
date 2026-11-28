/**
 * Affichage de la revanche avec désavantage (règles : src/game/handicap.ts) : annonce avant le
 * placement, étiquette discrète en haut de l'écran, pièces « au port » dans le carnet, bouton de
 * l'écran de fin (« Léa jouera avec 2 pièces de moins »).
 */

import { COLORS } from '../config/pieces';
import { handicapText, nextHandicapLine, removedPieceName } from '../game/handicap';
import type { PlayerIndex } from '../game/protocol';
import type { PlayerSession } from '../game/session';
import type { App, GameCtx } from './app';
import { h, icon, toast } from './dom';
import { ICONS } from './icons';
import { pieceColorCss } from './themes';
import './handicap.css';

/** Annonce de la partie en cours, ou null sans désavantage. `you` : « Tu joues… » si c'est moi. */
export function handicapSentence(session: PlayerSession, you = true): string | null {
  const hc = session.handicap;
  const set = session.state.pieceSet ?? session.state.proposedSet;
  if (!hc || !set) return null;
  const mine = you && hc.p === session.state.me;
  return handicapText(hc, set, mine ? null : session.nameOf(hc.p));
}

/** Avant le placement (et à l'acceptation du jeu) : l'annonce complète. */
export function handicapNotice(session: PlayerSession): HTMLElement | null {
  const text = handicapSentence(session);
  if (!text) return null;
  const mine = session.handicap?.p === session.state.me;
  return h(
    'p',
    { class: 'notice handicap-notice', role: 'status' },
    h('strong', null, 'Revanche avec désavantage. '),
    `${text}. `,
    mine ? 'Ces pièces restent au port : tu ne les poses pas.' : 'Ces pièces restent au port : elles ne sont pas sur sa grille.',
  );
}

/** Étiquette discrète en haut de l'écran de jeu (rien sans désavantage). */
export function handicapBar(session: PlayerSession): HTMLElement | null {
  const text = handicapSentence(session);
  if (!text) return null;
  return h('div', { class: 'handicap-bar', role: 'status' }, h('span', { class: 'tag tag-muted' }, 'Désavantage'), h('span', null, text));
}

/** Carnet : les pièces retirées à `owner`, barrées et marquées « au port » (elles ne sont pas à trouver). */
export function dockedLegendItems(session: PlayerSession, owner: PlayerIndex): HTMLElement[] {
  const set = session.state.pieceSet;
  const cat = session.catalog;
  if (!set || !cat) return [];
  const removed = session.removedOf(owner);
  return cat.pieces
    .filter((p) => removed.has(p.id))
    .map((p) =>
      h(
        'li',
        { class: 'is-docked', title: 'Pièce retirée par le désavantage : elle n’est pas sur la grille.' },
        h('span', { class: 'swatch', style: { background: pieceColorCss(p.color, COLORS[p.color]?.hex) } }, COLORS[p.color]?.letter ?? '?'),
        h('span', null, removedPieceName(set, p.id)),
        h('span', { class: 'tag tag-muted' }, 'au port'),
      ),
    );
}

/**
 * Écran de fin : « Revanche avec désavantage », qui dit qui sera pénalisé et de combien.
 * Seulement pour celui qui lance la revanche (l'hôte), jamais en mode test.
 */
export function handicapRematchButton(app: App, ctx: GameCtx, session: PlayerSession, hostHere: boolean): HTMLElement | null {
  if (ctx.sandbox || !hostHere) return null;
  const next = session.nextHandicap;
  if (!next) return null;
  const mine = next.p === session.state.me && ctx.mode !== 'local';
  return h(
    'button',
    {
      class: 'btn btn-secondary handicap-rematch',
      onclick: () => {
        if (ctx.mode === 'online' && !session.connected) {
          toast('Aucun joueur n’est connecté : attends leur retour, ou republie la partie.', 'warn', 5000);
          return;
        }
        app.rematch(false, true);
      },
    },
    icon(ICONS.rotate),
    h('span', { class: 'handicap-label' }, h('span', null, 'Revanche avec désavantage'), h('span', { class: 'handicap-sub' }, nextHandicapLine(mine ? null : session.nameOf(next.p), next.count))),
  );
}
