/**
 * « Historique » : liste des parties terminées sur ce téléphone, et revue coup par coup.
 * Écran autonome (gère sa propre navigation interne, comme les Réglages).
 */

import { TEAMS, cellKey, parseMode, sameEdge, teamOf, wonGame, type Edge } from '../../engine';
import { clearHistory, deleteGame, fogActive, hasView, loadHistory, modeLabel, finalRanking, replaySession, reviewTurns, shotKnown, type HistGame, type HistoryFile } from '../../game/history';
import type { PlayerIndex } from '../../game/protocol';
import type { NoteMark, PlayerSession, TurnEntry } from '../../game/session';
import { playerColor } from '../app';
import { createBoard, describePieces, type BoardPiece, type EdgeShade } from '../boardView';
import { confirmBox, h, icon, toast } from '../dom';
import { ICONS } from '../icons';
import { describeSpell } from '../spellText';
import { spellOverlays } from '../spellVisual';
import { store } from '../storage';
import { headIcon } from '../headIcon';
import { playerChip, shieldAsPlacements, sunkAsPlacements, turnSummary } from './game';

const IC = {
  first: '<path d="M6 5v14M18 5l-9 7 9 7z"/>',
  last: '<path d="M18 5v14M6 5l9 7-9 7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
};

const PLAY_DELAY_MS = 1300;

type View = { kind: 'list' } | { kind: 'review'; id: string; fromList: boolean };

export interface HistoryScreen {
  el: HTMLElement;
  dispose(): void;
}

function dateText(t: number): string {
  try {
    return new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/** Pastille d'un joueur d'une partie enregistrée (couleur de sa place, comme dans le jeu). */
function chip(g: HistGame, i: PlayerIndex, opts: { name?: boolean; small?: boolean } = {}): HTMLElement {
  const name = g.names[i] || `Joueur ${i + 1}`;
  const me = i === g.me && g.mode !== 'local';
  return h(
    'span',
    { class: ['pchip', me ? 'is-me' : '', opts.small ? 'small' : ''].filter(Boolean).join(' '), title: name },
    h('span', { class: 'pchip-dot', style: { background: playerColor(i) } }, (name.trim()[0] ?? '?').toUpperCase()),
    opts.name === false ? null : h('span', { class: 'pchip-name' }, me ? 'Toi' : name),
  );
}

/** Équipes 2 contre 2 : l'équipe gagnante d'une partie enregistrée (null dans les autres modes). */
const winningTeam = (g: HistGame): 0 | 1 | null => (parseMode(g.gm) === 'teams' && g.names.length === 4 ? teamOf(g.win) : null);

/** Qui a gagné : le nom du gagnant, ou en Équipes le nom de l'équipe. */
const winnerText = (g: HistGame): string => {
  const t = winningTeam(g);
  return t === null ? g.names[g.win] : TEAMS[t].name;
};

/** Victoire / Défaite pour « moi » (Équipes : celle de mon équipe) ; en un seul téléphone, le nom du gagnant. */
function outcomeTag(g: HistGame): HTMLElement {
  if (g.mode === 'local') return h('span', { class: 'tag tag-muted' }, `${g.names[g.win]} gagne`);
  return wonGame(parseMode(g.gm) ?? 'standard', g.win, g.me, g.names.length) ? h('span', { class: 'tag tag-ok' }, 'Victoire') : h('span', { class: 'tag tag-bad' }, 'Défaite');
}

/** Tirs reçus par la grille de `owner` pendant les `k` premiers tours (public : tout le monde les a vus). */
function shadesAt(g: HistGame, owner: PlayerIndex, k: number): EdgeShade[] {
  const out: EdgeShade[] = [];
  const multi = g.names.length > 2;
  const fog = fogActive(g);
  g.log.slice(0, k).forEach((e, i) => {
    const last = i === k - 1;
    // Renvoi : le tir de `owner` repart sur sa grille, comme un tir du lanceur du Renvoi (connu de lui seul)
    const rf = e.by === owner && e.target !== owner ? g.views[String(e.target)]?.sec[String(e.n)]?.rf : undefined;
    if (rf && (!fog || e.target === g.me)) {
      const color = multi && !fog && !(g.mode !== 'local' && e.target === g.me) ? playerColor(e.target) : undefined;
      const edges = e.action.kind === 'shot' ? [e.action.edge] : e.action.kind === 'spell' ? (e.action.edges ?? []) : [];
      rf.forEach((sh, j) => {
        const edge = edges[j];
        if (!edge) return;
        const dist = sh.front?.dist;
        if (dist) out.push({ edge, kind: last ? 'front-last' : 'front', dist, color });
        else if (sameEdge(edge, sh.exit)) out.push({ edge, kind: last ? 'both-last' : 'in', color });
        else out.push({ edge, kind: last ? 'in-last' : 'in', color }, { edge: sh.exit, kind: last ? 'out-last' : 'out', color });
      });
      return;
    }
    if (e.target !== owner || e.by === owner) return;
    if (!shotKnown(g, e)) return; // Brouillard : seulement mes tirs
    const color = multi && !fog && !(g.mode !== 'local' && e.by === g.me) ? playerColor(e.by) : undefined; // Brouillard : pas d'auteur
    const shots: { edge: Edge; exit: Edge; dist?: number }[] = [];
    // Miroir truqué : la grille de `owner` est connue de ce téléphone, on montre la vraie sortie
    const w = g.views[String(owner)]?.sec[String(e.n)]?.w;
    const exitOf = (j: number, announced: Edge) => (w && w.i === j ? w.x : announced);
    if (e.action.kind === 'shot' && e.result.kind === 'shot' && !e.result.reflected) shots.push({ edge: e.action.edge, exit: exitOf(0, e.result.exit), dist: e.result.front?.dist });
    else if (e.action.kind === 'spell' && e.result.kind === 'spell' && e.result.shots && e.action.edges) {
      const edges = e.action.edges;
      e.result.shots.forEach((sh, j) => edges[j] && shots.push({ edge: edges[j], exit: exitOf(j, sh.exit) }));
    }
    for (const { edge, exit, dist } of shots) {
      if (dist) out.push({ edge, kind: last ? 'front-last' : 'front', dist, color });
      else if (sameEdge(edge, exit)) out.push({ edge, kind: last ? 'both-last' : 'in', color });
      else out.push({ edge, kind: last ? 'in-last' : 'in', color }, { edge: exit, kind: last ? 'out-last' : 'out', color });
    }
  });
  return out;
}

export function renderHistory(onHome: () => void, openId: string | null = null): HistoryScreen {
  const root = h('div', { class: 'screen history' });
  let view: View = { kind: 'list' };
  let file: HistoryFile = loadHistory(store);
  let k = 0;
  let owner: PlayerIndex = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stop = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const header = (title: string, back: () => void, right?: HTMLElement) =>
    h('header', { class: 'topbar' }, h('button', { class: 'icon-btn', 'aria-label': 'Retour', onclick: back }, icon(ICONS.chevronLeft)), h('h1', { class: 'grow' }, headIcon(title), title), right ?? h('span', { class: 'icon-btn placeholder' }));

  function show(): void {
    const oldScroll = root.querySelector('.scroll')?.scrollTop ?? 0;
    if (view.kind === 'list') root.replaceChildren(...listView());
    else {
      const parts = reviewView(view);
      root.replaceChildren(...parts);
      root.querySelector('.scroll')?.scrollTo(0, oldScroll);
    }
  }

  // ---------- liste ----------

  function listView(): HTMLElement[] {
    stop();
    file = loadHistory(store);
    const clear = file.games.length
      ? h(
          'button',
          {
            class: 'icon-btn',
            'aria-label': 'Tout effacer',
            onclick: async () => {
              if (await confirmBox('Tout effacer ?', `Les ${file.games.length} parties enregistrées sur ce téléphone seront supprimées.`, 'Tout effacer', true)) {
                clearHistory(store);
                show();
              }
            },
          },
          icon(ICONS.trash),
        )
      : undefined;
    const body = file.games.length
      ? h(
          'ul',
          { class: 'hist-list' },
          ...file.games.map((g) => {
            const rank = finalRanking(g);
            return h(
              'li',
              { class: 'hist-item' },
              h(
                'button',
                { class: 'hist-card', onclick: () => open(g.id, true) },
                h('div', { class: 'hist-row' }, h('strong', null, dateText(g.t)), h('span', { class: 'muted small' }, modeLabel(g)), h('span', { class: 'grow' }), outcomeTag(g)),
                h('div', { class: 'hist-row hist-chips' }, ...g.names.map((_, i) => chip(g, i as PlayerIndex))),
                h(
                  'div',
                  { class: 'muted small' },
                  g.names.length > 2 ? `${winningTeam(g) === null ? '' : `${winnerText(g)} gagne · `}Classement : ${rank.map((i, n) => `${n + 1}. ${g.names[i]}`).join(' · ')}` : `Gagnant : ${g.names[g.win]}`,
                  ` · ${g.log.length} tour${g.log.length > 1 ? 's' : ''}`,
                ),
              ),
              h(
                'button',
                {
                  class: 'icon-btn',
                  'aria-label': 'Supprimer cette partie',
                  onclick: async () => {
                    if (await confirmBox('Supprimer cette partie ?', `${dateText(g.t)} · ${modeLabel(g)}`, 'Supprimer', true)) {
                      deleteGame(store, g.id);
                      show();
                    }
                  },
                },
                icon(ICONS.trash),
              ),
            );
          }),
        )
      : h('p', { class: 'muted center' }, 'Aucune partie terminée pour l’instant. Les parties finies apparaissent ici.');
    return [
      header('Historique', onHome, clear),
      h('main', { class: 'scroll' }, body, file.games.length ? h('p', { class: 'muted small center' }, 'Les 50 dernières parties sont gardées sur ce téléphone.') : null),
    ];
  }

  function open(id: string, fromList: boolean): void {
    file = loadHistory(store);
    const g = file.games.find((x) => x.id === id);
    if (!g) {
      toast('Cette partie n’est pas (ou plus) dans l’historique.', 'warn');
      view = { kind: 'list' };
      show();
      return;
    }
    stop();
    view = { kind: 'review', id, fromList };
    k = 0;
    owner = g.me;
    show();
  }

  // ---------- revue ----------

  /** Texte d'un tour, avec le sort secret que ce téléphone connaît. */
  function stepText(e: TurnEntry, g: HistGame, session: PlayerSession): HTMLElement {
    const self = e.result.kind === 'spell' && e.result.spell === 'self' ? Object.values(g.views).map((v) => v.self[String(e.n)]).find(Boolean) : undefined;
    if (self) return h('span', { class: 'turn-desc' }, h('span', { class: 'tag tag-spell' }, 'Sort'), ' ', describeSpell(e, session.catalog, self, (i) => session.nameOf(i), session.state.me));
    if (e.result.kind === 'spell' && e.result.spell === 'snitch') return h('span', { class: 'turn-desc' }, h('span', { class: 'tag tag-spell' }, 'Sort'), ' ', describeSpell(e, session.catalog, undefined, (i) => session.nameOf(i), session.state.me));
    return turnSummary(e, session.catalog, session);
  }

  /** Brouillard : texte d'un tour des autres, sans auteur ni détail (comme dans la liste en partie). */
  function fogStepText(e: TurnEntry, level: string, session: PlayerSession): HTMLElement {
    if (level === 'elim') return h('span', { class: 'turn-desc' }, h('span', { class: 'tag tag-bad' }, 'Élimination'), e.target === session.state.me ? ' Tu es éliminé' : ` ${session.nameOf(e.target)} est éliminé`);
    return h('span', { class: 'muted' }, session.playerCount === 2 ? 'L’adversaire a joué : caché par le Brouillard.' : 'Un autre joueur a joué : caché par le Brouillard.');
  }

  function reviewView(v: Extract<View, { kind: 'review' }>): HTMLElement[] {
    const g = file.games.find((x) => x.id === v.id);
    const set = g && file.sets[g.set];
    if (!g || !set) return listView();
    const N = g.log.length;
    k = Math.max(0, Math.min(N, k));
    const me = g.me;
    const sMe = replaySession(g, set, me, k);
    const cat = sMe.catalog!;
    const entry = k > 0 ? sMe.state.log[k - 1] : null;

    // grille affichée : la vraie si cet appareil la connaît, sinon ce qu'on en savait
    const own = hasView(g, owner) ? replaySession(g, set, owner, k) : null;
    let pieces: BoardPiece[];
    let boardCat = cat;
    let sunkIds = new Set<string>();
    const ownFog = !!own && owner === g.me && fogActive(g); // Brouillard : ma grille sans coulées ni fissures
    if (own) {
      boardCat = own.catalog!;
      // Brouillard : ma propre grille reste comme je l'ai placée (ni coulée ni fissurée) ; le tri garde le vrai état
      const mine = ownFog;
      const realSunk = own.mySunk;
      sunkIds = mine ? own.shownMySunk : realSunk;
      const broken = mine ? own.shownMyShieldBroken : own.myShieldBroken;
      pieces = [...own.state.placement].sort((a, b) => Number(realSunk.has(b.pieceId)) - Number(realSunk.has(a.pieceId))).map((p) => ({ ...p, style: sunkIds.has(p.pieceId) ? ('sunk' as const) : ('normal' as const), cracked: broken.has(p.pieceId) && !sunkIds.has(p.pieceId) }));
    } else {
      // Brouillard : seulement les pièces que j'ai coulées moi-même sur la grille des autres (comme en partie)
      const ownerCat = sMe.catalogFor(owner) ?? cat; // sans ses pièces retirées (revanche avec désavantage)
      const sunk = sunkAsPlacements(sMe.visibleSunkClaimsOf(owner), ownerCat);
      sunkIds = sunk.ids;
      pieces = [...sunk.placements.map((p) => ({ ...p, style: 'sunk' as const })), ...shieldAsPlacements(sMe.visibleShieldClaimsOf(owner), ownerCat, sunk.ids).placements];
    }
    const ownerSession = own ?? sMe;
    const secretEntry = ownerSession.state.log[k - 1];
    const level = entry ? sMe.fogOf(entry) : 'full';
    const detail = level === 'full'; // Brouillard : pas de détail sur les tours cachés des autres
    const paths = detail && entry && entry.target === owner && secretEntry?.secret ? (secretEntry.secret.paths?.length ? secretEntry.secret.paths : [secretEntry.secret.path]).filter((p) => p.length > 1).map((points) => ({ points })) : [];
    const claimCells = detail && entry && entry.target === owner && entry.action.kind === 'claim' ? entry.action.claim.cells : [];
    const selfSpell = entry ? Object.values(g.views).map((x) => x.self[String(entry.n)]).find(Boolean) : undefined;
    const board = createBoard({
      catalog: boardCat,
      gutter: 'labels',
      label: `Grille de ${g.names[owner]}`,
      description: describePieces(pieces, boardCat, sunkIds),
      pieces,
      paths,
      edgeShades: shadesAt(g, owner, k),
      overlays: detail && entry && entry.target === owner ? spellOverlays(secretEntry ?? entry, boardCat.size, selfSpell) : [],
      marks: Object.fromEntries(claimCells.map((c) => [cellKey(c), '?' as NoteMark])),
    });

    const alive = sMe.alivePlayers;
    const selector = h(
      'div',
      { class: 'hist-owners', role: 'group', 'aria-label': 'Grille affichée' },
      ...g.names.map((_, i) => {
        const dead = !alive.includes(i as PlayerIndex);
        return h(
          'button',
          { class: `hist-owner${owner === i ? ' active' : ''}${dead ? ' is-dead' : ''}`, 'aria-pressed': owner === i ? 'true' : 'false', onclick: () => { owner = i as PlayerIndex; show(); } },
          chip(g, i as PlayerIndex, { small: true }),
        );
      }),
    );

    const known = hasView(g, owner);
    const ownerName = owner === me && g.mode !== 'local' ? 'Ta grille' : `Grille de ${g.names[owner]}`;
    const remaining = known ? own!.state.placement.length - own!.state.placement.filter((p) => sunkIds.has(p.pieceId)).length : null;
    const notes: HTMLElement[] = [];
    if (known && g.approx) notes.push(h('p', { class: 'muted small' }, 'Le placement de départ de cette partie n’a pas été suivi : les pièces sont montrées à leur place de fin.'));
    if (!known) notes.push(h('p', { class: 'muted small' }, fogActive(g) ? 'On ne voit que ce que tu savais : tes tirs et les pièces que tu as coulées. Cette grille n’a pas été montrée.' : 'On ne voit que ce que tu savais : tirs publics et pièces coulées déclarées. Cette grille n’a pas été montrée.'));

    const stepCard = h(
      'div',
      { class: 'card card-result hist-step' },
      h('div', { class: 'card-label' }, k === 0 ? `Début · ${g.names[g.first]} commence` : `Tour ${k} sur ${N}`),
      entry && (level === 'hidden' || level === 'elim')
        ? h('div', { class: 'hist-step-body' }, fogStepText(entry, level, sMe))
        : entry
        ? h(
            'div',
            { class: 'hist-step-body' },
            h('span', { class: 'who who-multi' }, playerChip(sMe, entry.by, { name: false }), entry.target !== entry.by ? h('span', { class: 'arrow', 'aria-label': 'vise' }, '→') : null, entry.target !== entry.by ? playerChip(sMe, entry.target, { name: false }) : null),
            h('div', null, h('strong', null, entry.by === me && g.mode !== 'local' ? 'Toi' : g.names[entry.by]), entry.target !== entry.by ? ` sur ${entry.target === me && g.mode !== 'local' ? 'toi' : g.names[entry.target]}` : '', ' : ', stepText(entry, g, sMe)),
          )
        : h('p', { class: 'muted' }, 'Les grilles au départ. Touche « suivant » pour avancer.'),
      k === N ? h('p', { class: 'hist-end' }, `Fin de partie : ${winnerText(g)} gagne.`) : null,
    );

    const fullSession = replaySession(g, set, me, N);
    const list = h(
      'ol',
      { class: 'history-list selectable' },
      ...reviewTurns(fullSession).map(({ e, level: lv }) => {
        const i = e.n;
        const plain = lv === 'full';
        return h(
          'li',
          { class: i === k - 1 ? 'active' : '' },
          h(
            'button',
            { class: 'history-btn', 'aria-current': i === k - 1 ? 'step' : undefined, onclick: () => go(i + 1) },
            h('span', { class: 'who' }, `n°${i + 1}`),
            plain ? playerChip(sMe, e.by, { name: false, small: true }) : null,
            plain ? stepText(e, g, sMe) : fogStepText(e, lv, sMe),
          ),
        );
      }),
    );

    const slider = h('input', { class: 'hist-slider', type: 'range', min: 0, max: N, step: 1, 'aria-label': 'Étape de la partie' });
    slider.value = String(k);
    slider.addEventListener('input', () => {
      stop();
      go(Number(slider.value));
    });
    const btn = (label: string, ic: string, onclick: () => void, disabled: boolean, kind = 'secondary') => h('button', { class: `btn btn-${kind} hist-ctl`, 'aria-label': label, disabled, onclick }, icon(ic));
    const playing = timer !== null;
    const controls = h(
      'footer',
      { class: 'actionbar hist-controls' },
      h('div', { class: 'hist-slider-row' }, h('span', { class: 'muted small' }, `${k}/${N}`), slider),
      h(
        'div',
        { class: 'hist-buttons' },
        btn('Début', IC.first, () => go(0), k === 0),
        btn('Précédent', ICONS.chevronLeft, () => go(k - 1), k === 0),
        btn(playing ? 'Pause' : 'Lecture automatique', playing ? IC.pause : ICONS.play, () => (playing ? pause() : play()), k === N && !playing, 'primary'),
        btn('Suivant', ICONS.chevronRight, () => go(k + 1), k === N),
        btn('Fin', IC.last, () => go(N), k === N),
      ),
    );

    return [
      header('Revoir la partie', () => {
        stop();
        if (v.fromList) {
          view = { kind: 'list' };
          show();
        } else onHome();
      }),
      h(
        'main',
        { class: 'scroll' },
        h('p', { class: 'muted small hist-meta' }, `${dateText(g.t)} · ${modeLabel(g)} · `, outcomeTag(g)),
        stepCard,
        selector,
        h('h2', { class: 'screen-title' }, ownerName, remaining !== null ? h('span', { class: 'count' }, ownFog ? `${own!.state.placement.length} pièces` : `${remaining}/${own!.state.placement.length} pièces à flot`) : h('span', { class: 'count' }, `${sunkIds.size} pièce${sunkIds.size > 1 ? 's' : ''} coulée${sunkIds.size > 1 ? 's' : ''}`)),
        board.root,
        ...notes,
        h('section', { class: 'history' }, h('h3', null, 'Tous les tours (touche pour y aller)'), list),
      ),
      controls,
    ];
  }

  function go(next: number): void {
    k = next;
    if (view.kind === 'review') {
      const g = file.games.find((x) => x.id === (view as { id: string }).id);
      if (g && k >= g.log.length) stop();
    }
    show();
  }

  function play(): void {
    if (view.kind !== 'review') return;
    const g = file.games.find((x) => x.id === (view as { id: string }).id);
    if (!g) return;
    if (k >= g.log.length) k = 0;
    stop();
    timer = setInterval(() => go(k + 1), PLAY_DELAY_MS);
    show();
  }

  function pause(): void {
    stop();
    show();
  }

  if (openId) open(openId, false);
  else show();
  return {
    el: root,
    dispose: stop,
  };
}
