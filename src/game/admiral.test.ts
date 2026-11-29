/**
 * Amiral : choix secret au placement (robot et « Prêt » sans choix : au hasard), élimination quand
 * l'amiral coule (annoncée dans le résultat), à 2, 3 et 4 joueurs, Camouflage, pièce blindée, Tempête,
 * Déménagement, Pivot, Renfort, Résurrection, revanche avec désavantage, messages réseau invalides,
 * sauvegarde et reconnexion, robot, téléphone passé.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { catalogOf, modeAllowed, modeDef, outcomeOf, type PieceSet, type ModeTurn } from '../engine';
import { driveBot } from './bot';
import { isValidResult, parseMessage, type PlayerIndex } from './protocol';
import { PlayerSession } from './session';
import { MemStore, afloat, cfg, claimOf, flush, modeGame, pairGame, ready, send, shootSomewhere, sink } from './modeTestKit';

afterEach(() => vi.unstubAllGlobals());

/** L'amiral de chacun : sa barre de 3 bleue (ou la pièce donnée). */
const pick = (id = 'barre3.bleu.1') => (s: PlayerSession) => expect(s.setAdmiral(id)).toBe(true);
const last = (s: PlayerSession) => s.state.log[s.state.log.length - 1];

describe('Amiral : fiche et choix', () => {
  it('fiche complète, tous contextes de 2 à 4 joueurs', () => {
    const d = modeDef('admiral');
    expect(d.name).toBe('Amiral');
    expect(d.rules.join(' ')).toMatch(/Renfort/);
    for (const ctx of ['online', 'local', 'bot'] as const) expect(modeAllowed('admiral', ctx, 2)).toBe(true);
    expect(modeAllowed('admiral', 'online', 4)).toBe(true);
  });

  it('on désigne une de ses pièces avant « Prêt » seulement ; jamais une pièce inconnue ; hors de ce mode, rien', async () => {
    const { sessions: [a, b] } = await modeGame(2, 'admiral', { beforeReady: (s, i) => (i === 0 ? pick()(s) : undefined) });
    expect(a.admiral).toBe('barre3.bleu.1');
    expect(b.admiral).not.toBeNull(); // pas de choix : tirage au hasard au moment de « Prêt »
    expect(b.admiralValid(b.admiral)).toBe(true);
    expect(a.setAdmiral('carre.rouge.1')).toBe(false); // figé une fois prêt
    const std = await modeGame(2, 'standard');
    expect(std.sessions[0].admiral).toBeNull();
    expect(std.sessions[0].state.admiral).toBeUndefined();
  });

  it('avant « Prêt » : refus d’une pièce hors du jeu ou d’un id forgé ; null retire le choix', async () => {
    const { a } = await pairGame('local', 'admiral');
    a.setPlacement([]);
    expect(a.setAdmiral('inconnue.1')).toBe(false);
    expect(a.setAdmiral('x3.barre3.bleu')).toBe(false); // forme d'un Renfort : jamais l'amiral
    expect(a.setAdmiral('carre.rouge.1')).toBe(true);
    expect(a.setAdmiral(null)).toBe(true);
    expect(a.admiral).toBeNull();
  });
});

describe('Amiral : élimination', () => {
  it('à deux : les autres pièces coulent sans éliminer ; l’amiral coulé élimine tout de suite et l’annonce', async () => {
    const { sessions: [a, b] } = await modeGame(2, 'admiral', { beforeReady: pick() });
    const others = b.state.placement.map((p) => p.pieceId).filter((id) => id !== 'barre3.bleu.1');
    // A coule toutes les autres pièces de B (B tire entre-temps)
    for (const id of others) {
      expect(sink(a, b, id)).toBe(true);
      await flush();
      expect(b.isAlive(1)).toBe(true);
      expect(shootSomewhere(b, 0)).toBe(true);
      await flush();
    }
    expect(b.mySunk.size).toBe(others.length);
    expect(a.winner).toBeNull();
    expect(sink(a, b, 'barre3.bleu.1')).toBe(true);
    await flush();
    for (const s of [a, b]) {
      expect(last(s).result).toEqual({ kind: 'claim', ok: true, eliminated: true, admiral: true });
      expect(s.winner).toBe(0);
      expect(s.outcome.reason).toBe('last');
    }
  });

  it('à trois et à quatre : un joueur dont l’amiral coule est éliminé, ses autres pièces ne comptent plus, la partie continue', async () => {
    for (const n of [3, 4]) {
      const { sessions, errors } = await modeGame(n, 'admiral', { beforeReady: pick() });
      const [a, b, c] = sessions;
      expect(sink(a, b, 'barre3.bleu.1')).toBe(true); // premier coup : l'amiral de B
      await flush();
      for (const s of sessions) {
        expect(s.isAlive(1)).toBe(false);
        expect(s.winner).toBeNull();
      }
      expect(b.mySunk.size).toBe(1); // ses autres pièces restent sur la grille
      expect(c.isMyTurn).toBe(true); // B est sauté
      expect(c.targetBlocked(1)).toMatch(/éliminé/);
      expect(c.claim(claimOf(b, afloat(b)), 1)).toBe(false);
      // C coule l'amiral de A, puis (à 4) D celui de C : le dernier à flot gagne
      expect(sink(c, a, 'barre3.bleu.1')).toBe(true);
      await flush();
      if (n === 4) {
        const d = sessions[3];
        expect(sink(d, c, 'barre3.bleu.1')).toBe(true);
        await flush();
      }
      const winner = n === 4 ? 3 : 2;
      for (const s of sessions) {
        expect(s.winner).toBe(winner);
        expect(s.ranking[0]).toBe(winner);
        expect(s.ranking.at(-1)).toBe(1); // B éliminé en premier
      }
      expect(errors.flat()).toEqual([]);
    }
  });

  it('pur : sans « amiral », une élimination n’existe pas dans ce mode ; le dernier à flot gagne', () => {
    const e = (target: number): ModeTurn => ({ by: 0 as PlayerIndex, target: target as PlayerIndex, action: { kind: 'claim' }, result: { kind: 'claim', ok: true, eliminated: true, admiral: true } });
    expect(outcomeOf('admiral', [e(1)], 3).over).toBe(false);
    expect(outcomeOf('admiral', [e(1), e(2)], 3)).toMatchObject({ over: true, winner: 0, reason: 'last' });
  });
});

describe('Amiral : sorts et pièces spéciales', () => {
  it('Camouflage : la déclaration juste de l’amiral est refusée, son joueur reste en jeu', async () => {
    const { sessions: [a, b] } = await modeGame(2, 'admiral', { beforeReady: pick() });
    expect(shootSomewhere(a, 1)).toBe(true);
    await flush();
    b.state.spells.push('camouflage');
    expect(b.cast('camouflage')).toBe(true);
    await flush();
    expect(sink(a, b, 'barre3.bleu.1')).toBe(true);
    await flush();
    expect(last(a).result).toEqual({ kind: 'claim', ok: false });
    expect(a.isAlive(1)).toBe(true);
    expect(shootSomewhere(b, 0)).toBe(true);
    await flush();
    expect(sink(a, b, 'barre3.bleu.1')).toBe(true);
    await flush();
    expect(a.winner).toBe(0);
  });

  it('pièce blindée : un amiral blindé se déclare deux fois (bouclier, puis élimination)', async () => {
    const ARMORED: PieceSet = { ...CLASSIC_SET, id: 'blinde', entries: CLASSIC_SET.entries.map((e) => (e.shape === 'barre3' ? { ...e, armored: true } : e)) };
    const { sessions: [a, b] } = await modeGame(2, 'admiral', { set: ARMORED, beforeReady: pick() });
    expect(sink(a, b, 'barre3.bleu.1')).toBe(true);
    await flush();
    expect(last(b).result).toEqual({ kind: 'claim', ok: true, shield: true });
    expect(b.isAlive(1)).toBe(true);
    expect(shootSomewhere(b, 0)).toBe(true);
    await flush();
    expect(sink(a, b, 'barre3.bleu.1')).toBe(true);
    await flush();
    expect(last(a).result).toEqual({ kind: 'claim', ok: true, eliminated: true, admiral: true });
  });

  it('Tempête, Déménagement et Pivot : l’amiral reste l’amiral, à sa nouvelle place', async () => {
    for (const spell of ['shuffle', 'relocate', 'pivot']) {
      const { sessions: [a, b], errors } = await modeGame(2, 'admiral', { beforeReady: pick() });
      expect(shootSomewhere(a, 1)).toBe(true);
      await flush();
      b.state.spells.push(spell);
      const moved = (pl: typeof b.state.placement) => JSON.stringify(pl);
      const before = moved(b.state.placement);
      expect(b.cast(spell)).toBe(true);
      await flush();
      expect(moved(b.state.placement)).not.toBe(before); // une pièce au moins a bougé (peut-être l'amiral)
      expect(b.admiral).toBe('barre3.bleu.1');
      expect(sink(a, b, 'barre3.bleu.1')).toBe(true); // déclaré à sa position actuelle
      await flush();
      expect(a.winner).toBe(0);
      expect(errors.flat()).toEqual([]);
    }
  });

  it('Renfort : la pièce ajoutée n’est jamais l’amiral ; la couler n’élimine pas', async () => {
    const { sessions: [a, b] } = await modeGame(2, 'admiral', { beforeReady: pick() });
    expect(shootSomewhere(a, 1)).toBe(true);
    await flush();
    b.state.spells.push('addpiece');
    // une case libre pour un carré
    const taken = new Set(b.state.placement.flatMap((p) => claimOf(b, p.pieceId).cells.map((c) => `${c.r},${c.c}`)));
    let spot: { r: number; c: number; rot: 0 } | undefined;
    for (let r = 0; r < 10 && !spot; r++) for (let c = 0; c < 10 && !spot; c++) if (!taken.has(`${r},${c}`)) spot = { r, c, rot: 0 };
    expect(b.cast('addpiece', { shape: 'carre', color: 'rouge' }, spot)).toBe(true);
    await flush();
    const added = b.state.placement.find((p) => p.pieceId.startsWith('x'))!.pieceId;
    expect(b.admiral).toBe('barre3.bleu.1');
    expect(b.admiralValid(added)).toBe(false);
    a.state.spells = [];
    expect(a.claim(claimOf(b, added), 1)).toBe(true);
    await flush();
    expect(last(a).result).toEqual({ kind: 'claim', ok: true });
    expect(a.isAlive(1)).toBe(true);
  });

  it('Résurrection : impossible pour l’amiral, son joueur est éliminé et ne rejoue plus', async () => {
    const { sessions: [a, b, c] } = await modeGame(3, 'admiral', { beforeReady: pick() });
    b.state.spells.push('revive');
    expect(sink(a, b, 'barre3.bleu.1')).toBe(true);
    await flush();
    expect(b.isAlive(1)).toBe(false);
    expect(b.isMyTurn).toBe(false);
    expect(b.cast('revive')).toBe(false);
    expect(c.isMyTurn).toBe(true);
  });
});

describe('Amiral : réseau, sauvegarde, revanche', () => {
  it('protocole : « amiral » seulement sur une déclaration juste qui élimine ; aucun champ en trop', () => {
    expect(isValidResult({ kind: 'claim', ok: true, eliminated: true, admiral: true })).toBe(true);
    expect(isValidResult({ kind: 'claim', ok: true, admiral: true })).toBe(false);
    expect(isValidResult({ kind: 'claim', ok: false, eliminated: true, admiral: true })).toBe(false);
    expect(isValidResult({ kind: 'claim', ok: true, eliminated: true, shield: true, admiral: true })).toBe(false);
    expect(isValidResult({ kind: 'claim', ok: true, eliminated: true, admiral: false })).toBe(false);
    expect(isValidResult({ kind: 'claim', ok: true, eliminated: true, admiral: 1 })).toBe(false);
    expect(isValidResult({ kind: 'claim', ok: true, who: 'barre3.bleu.1' })).toBe(false); // l'amiral n'est jamais révélé
    expect(parseMessage({ t: 'turn', turn: { n: 0, by: 0, target: 1, action: { kind: 'claim', claim: { color: 'bleu', shape: 'barre3', cells: [{ r: 0, c: 0 }] } }, result: { kind: 'claim', ok: true, admiral: true } } })).toBeNull();
  });

  it('session : « amiral coulé » hors du mode refusé ; élimination sans amiral refusée dans ce mode', async () => {
    for (const mode of ['standard', 'admiral'] as const) {
      const { sessions: [a, b, c], errors } = await modeGame(3, mode, { beforeReady: mode === 'admiral' ? pick() : undefined });
      const result = mode === 'standard' ? { kind: 'claim', ok: true, eliminated: true, admiral: true } : { kind: 'claim', ok: true, eliminated: true };
      // B forge le résultat d'une déclaration de A sur sa grille et l'envoie à C
      send(c, 1, { t: 'turn', turn: { n: 0, by: 0, target: 1, action: { kind: 'claim', claim: claimOf(b, 'barre3.bleu.1') }, result } });
      expect(c.state.log).toHaveLength(0);
      expect(errors[2].some((m) => (mode === 'standard' ? /amiral hors du mode/ : /élimination sans amiral/).test(m))).toBe(true);
      expect(a.state.log).toHaveLength(0);
    }
  });

  it('sauvegarde : l’amiral est gardé et reste secret (jamais dans un message) ; reconnexion après l’élimination', async () => {
    const stores = [new MemStore(), new MemStore(), new MemStore()];
    const sent: string[] = [];
    const { sessions, hub } = await modeGame(3, 'admiral', { stores, beforeReady: pick('L3.mauve.1') });
    const [a, b, c] = sessions;
    for (const p of hub.ports) {
      const orig = p.send.bind(p);
      p.send = (m, to) => {
        sent.push(JSON.stringify(m));
        orig(m, to);
      };
    }
    expect(PlayerSession.load(stores[1], 'k1')!.admiral).toBe('L3.mauve.1');
    hub.setConnected(2, false);
    expect(sink(a, b, 'L3.mauve.1')).toBe(true);
    await flush();
    expect(b.isAlive(1)).toBe(false);
    expect(c.state.log).toHaveLength(0);
    hub.setConnected(2, true);
    await flush(80);
    expect(c.state.log).toHaveLength(1);
    expect(c.isAlive(1)).toBe(false);
    expect(c.isMyTurn).toBe(true);
    expect(sent.some((m) => m.includes('"admiral":"'))).toBe(false); // l'id de l'amiral ne voyage jamais
    // une sauvegarde abîmée : l'amiral mal formé est oublié et retiré au hasard
    const raw = JSON.parse(stores[2].getItem('k2')!);
    raw.admiral = { evil: true };
    stores[2].setItem('k2', JSON.stringify(raw));
    const back = PlayerSession.load(stores[2], 'k2')!;
    expect(back.admiralValid(back.admiral)).toBe(true);
  });

  it('sauvegarde abîmée : le nouvel amiral tiré au hasard n’est jamais une pièce déjà coulée', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { sessions: [a, b] } = await modeGame(2, 'admiral', { stores, beforeReady: pick() });
    const others = b.state.placement.map((p) => p.pieceId).filter((id) => id !== 'barre3.bleu.1');
    for (const id of others) {
      expect(sink(a, b, id)).toBe(true);
      await flush();
      expect(shootSomewhere(b, 0)).toBe(true);
      await flush();
    }
    expect(b.isAlive(1)).toBe(true);
    const key = 'k1';
    const raw = JSON.parse(stores[1]!.getItem(key)!);
    raw.admiral = 'inconnue.9'; // forme correcte mais pièce qui n'existe pas
    stores[1]!.setItem(key, JSON.stringify(raw));
    for (let k = 0; k < 10; k++) {
      const back = PlayerSession.load(stores[1]!, key)!;
      expect(back.admiral).toBe('barre3.bleu.1'); // la seule pièce encore à flot
      expect(back.mySunk.has(back.admiral!)).toBe(false);
    }
  });

  it('revanche : l’amiral se rechoisit ; avec désavantage, une pièce retirée ne peut pas être l’amiral', async () => {
    const { sessions } = await modeGame(2, 'admiral', { beforeReady: pick() });
    const [a, b] = sessions;
    expect(sink(a, b, 'barre3.bleu.1')).toBe(true);
    await flush();
    expect(a.winner).toBe(0);
    expect(a.nextHandicap).toEqual({ p: 0, count: 1 });
    expect(a.startNewGame(undefined, undefined, false, undefined, 'admiral', true)).toBe(true);
    await flush();
    b.acceptProposedSet();
    await flush();
    for (const s of sessions) expect(s.admiral).toBeNull();
    const removed = [...a.removedOf(0)];
    expect(removed).toHaveLength(1);
    expect(a.setAdmiral(removed[0])).toBe(false);
    expect(a.randomMyPlacement().some((p) => p.pieceId === removed[0])).toBe(false);
    ready(a, 3);
    ready(b, 4);
    await flush();
    expect(a.admiralValid(a.admiral)).toBe(true);
    expect(removed).not.toContain(a.admiral);
  });

  it('un désavantage reçu par l’invité pendant le placement efface un amiral devenu retiré', async () => {
    const { appFingerprint, PROTOCOL_VERSION } = await import('./protocol');
    const { freshState } = await import('./session');
    const g = new PlayerSession(freshState('online', 1, 'Bo', '', null));
    const sync = (hc: unknown) => ({ t: 'sync', v: PROTOCOL_VERSION, fp: appFingerprint(), gameId: 'g1', me: 0, name: 'Ana', ready: false, firstPlayer: null, log: [], pending: null, set: CLASSIC_SET, setHash: null, cfg, mode: 'admiral', limit: 0, players: ['Ana', 'Bo'], launched: true, hc });
    send(g, 0, sync(null));
    g.acceptProposedSet();
    expect(g.phase).toBe('setup');
    expect(g.setAdmiral('barre3.bleu.1')).toBe(true);
    send(g, 0, sync({ p: 1, ids: ['barre3.bleu.1'] }));
    expect(g.removedOf(1).has('barre3.bleu.1')).toBe(true);
    expect(g.admiral).toBeNull();
    expect(g.setAdmiral('barre3.bleu.1')).toBe(false);
    expect(g.setAdmiral('L3.mauve.1')).toBe(true);
  });
});

describe('Amiral : robot et téléphone passé', () => {
  it('le robot choisit son amiral au hasard et ne bloque jamais ; couler son amiral fait gagner', async () => {
    vi.stubGlobal('window', globalThis);
    const { a, b } = await pairGame('bot', 'admiral');
    const stop = driveBot(b, 0);
    ready(a, 9, pick());
    await flush(80);
    expect(a.phase).toBe('playing');
    expect(b.admiralValid(b.admiral)).toBe(true);
    for (let r = 0; r < 60 && a.phase !== 'over'; r++) {
      if (a.isMyTurn && !a.state.pending) a.claim(claimOf(b, b.admiral!), 1);
      await flush(10);
    }
    stop();
    expect(a.winner).toBe(0);
    expect(b.state.log.at(-1)!.result).toMatchObject({ admiral: true });
  });

  it('un seul téléphone : chacun choisit le sien, sans voir celui de l’autre', async () => {
    const { a, b } = await pairGame('local', 'admiral');
    ready(a, 1, pick('carre.rouge.1'));
    ready(b, 2, pick('L3.mauve.1'));
    await flush();
    expect(a.admiral).toBe('carre.rouge.1');
    expect(b.admiral).toBe('L3.mauve.1');
    expect(a.phase).toBe('playing');
    expect(catalogOf(CLASSIC_SET).pieces.some((p) => p.id === a.admiral)).toBe(true);
    // couler l'amiral de l'autre (le joueur dont c'est le tour) termine la partie
    const [att, def] = a.isMyTurn ? [a, b] : [b, a];
    expect(att.claim(claimOf(def, def.admiral!), def.state.me)).toBe(true);
    await flush();
    expect(a.winner).toBe(att.state.me);
    expect(b.winner).toBe(att.state.me);
  });
});
