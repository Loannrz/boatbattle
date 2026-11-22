// Taille de grille réglable : validation du protocole selon la taille, partie en ligne à 14 et à 6,
// empreinte qui empêche deux tailles différentes, historique, sauvegarde sans taille.
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { catalogOf, randomPlacement, seededRandom, setHash, type PieceSet } from '../engine';
import { PROTOCOL_VERSION, appFingerprint, isValidAction, isValidPieceSet, isValidResult, isValidTurn, parseMessage } from './protocol';
import { isHistGame } from './history';
import { PlayerSession, freshState, newGameId, type KeyValueStore } from './session';
import { createLocalPair } from './transport';

const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};
const sized = (set: PieceSet, gridSize: number): PieceSet => ({ ...set, id: `${set.id}-${gridSize}`, gridSize });
const shot = (index: number, side = 'top') => ({ kind: 'shot', edge: { side, index } });

describe('protocole : positions vérifiées selon la taille de la grille', () => {
  it('tir : index refusé hors de la grille, à 6, 10 et 14', () => {
    expect(isValidAction(shot(13))).toBe(false); // sans taille : 10
    expect(isValidAction(shot(13), 14)).toBe(true);
    expect(isValidAction(shot(14), 14)).toBe(false);
    expect(isValidAction(shot(5, 'left'), 6)).toBe(true);
    expect(isValidAction(shot(6, 'left'), 6)).toBe(false);
    expect(isValidAction(shot(9), 6)).toBe(false);
  });

  it('déclaration, sorts à case, ligne et bords : bornes de la grille', () => {
    const claim = (r: number, c: number) => ({ kind: 'claim', claim: { color: 'rouge', shape: 'carre', cells: [{ r, c }] } });
    expect(isValidAction(claim(5, 5), 6)).toBe(true);
    expect(isValidAction(claim(6, 0), 6)).toBe(false);
    expect(isValidAction(claim(13, 13), 14)).toBe(true);
    expect(isValidAction(claim(13, 13))).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'reveal', r: 13, c: 0 }, 14)).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'reveal', r: 6, c: 0 }, 6)).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'radar', axis: 'col', index: 13 }, 14)).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'radar', axis: 'col', index: 6 }, 6)).toBe(false);
    const run = (start: number, count: number) => Array.from({ length: count }, (_, k) => ({ side: 'left', index: start + k }));
    expect(isValidAction({ kind: 'spell', spell: 'rafale', edges: run(1, 5) }, 6)).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'rafale', edges: run(2, 5) }, 6)).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'double', edges: [{ side: 'top', index: 0 }, { side: 'right', index: 13 }] }, 14)).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'revive', shape: 'carre', color: 'rouge', cells: [{ r: 7, c: 7 }] }, 6)).toBe(false);
  });

  it('résultats : sortie, distance du tir de face, histogramme, loupe', () => {
    const exit = (index: number) => ({ kind: 'shot', exit: { side: 'bottom', index }, colors: [] });
    expect(isValidResult(exit(13), 14)).toBe(true);
    expect(isValidResult(exit(13))).toBe(false);
    expect(isValidResult(exit(6), 6)).toBe(false);
    const front = (dist: number) => ({ kind: 'shot', exit: { side: 'top', index: 0 }, colors: [], front: { color: 'rouge', dist } });
    expect(isValidResult(front(14), 14)).toBe(true);
    expect(isValidResult(front(15), 14)).toBe(false);
    expect(isValidResult(front(7), 6)).toBe(false);
    const histo = (n: number) => ({ kind: 'spell', spell: 'histo', counts: Array(n).fill(1) });
    expect(isValidResult(histo(14), 14)).toBe(true);
    expect(isValidResult(histo(10), 14)).toBe(false); // une ligne par ligne de la grille
    expect(isValidResult(histo(6), 6)).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'loupe', cells: [{ r: 12, c: 13, color: null }] }, 14)).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'loupe', cells: [{ r: 12, c: 13, color: null }] }, 10)).toBe(false);
  });

  it('parseMessage : taille de la partie, ou taille du jeu qu’apporte un sync', () => {
    const action = { t: 'action', n: 0, target: 1, action: shot(12) };
    expect(parseMessage(action)).toBeNull(); // sans taille : 10
    expect(parseMessage(action, 10)).toBeNull();
    expect(parseMessage(action, 14)).not.toBeNull();
    expect(parseMessage({ t: 'action', n: 0, target: 1, action: shot(6) }, 6)).toBeNull();
    const turn = { n: 0, by: 0, target: 1, action: shot(12), result: { kind: 'shot', exit: { side: 'bottom', index: 12 }, colors: [] } };
    expect(parseMessage({ t: 'turn', turn }, 14)).not.toBeNull();
    expect(parseMessage({ t: 'turn', turn }, 10)).toBeNull();
    expect(isValidTurn(turn, 14)).toBe(true);
    expect(isValidTurn(turn)).toBe(false);
    const big = sized(CLASSIC_SET, 14);
    const sync = { t: 'sync', v: PROTOCOL_VERSION, fp: appFingerprint(), gameId: 'g', me: 0, name: 'A', ready: true, firstPlayer: 0, log: [turn], pending: null, set: big, setHash: setHash(big) };
    expect(parseMessage(sync, 10)).not.toBeNull(); // le journal se lit à la taille du jeu apporté
    expect(parseMessage({ ...sync, set: null, setHash: null }, 10)).toBeNull();
    expect(parseMessage({ ...sync, set: null, setHash: null }, 14)).not.toBeNull();
    expect(parseMessage({ ...sync, set: sized(CLASSIC_SET, 6), setHash: null })).toBeNull(); // index 12 hors d'une grille de 6
  });

  it('jeu de pièces reçu : taille hors bornes ou non entière refusée', () => {
    for (const bad of [5, 15, 10.5, '12', -1]) {
      const set = { ...CLASSIC_SET, gridSize: bad };
      expect(isValidPieceSet(set)).toBe(false);
      expect(parseMessage({ t: 'newgame', gameId: 'g', set })).toBeNull();
    }
    expect(isValidPieceSet(sized(CLASSIC_SET, 6))).toBe(true);
    expect(isValidPieceSet(sized(CLASSIC_SET, 14))).toBe(true);
    expect(parseMessage({ t: 'newgame', gameId: 'g', set: sized(CLASSIC_SET, 14) })).toMatchObject({ t: 'newgame', set: { gridSize: 14 } });
  });

  it('version de protocole montée (une app sans taille de grille est refusée à la connexion)', () => {
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(6);
  });
});

/** Hôte + invité en ligne avec le jeu `set` ; l'invité accepte ; les deux placent au hasard et sont prêts. */
async function onlineGame(set: PieceSet) {
  const host = new PlayerSession(freshState('online', 0, 'Alice', newGameId(), set), null, '', () => 0.1);
  const guest = new PlayerSession(freshState('online', 1, 'Bob', '', null));
  const [ta, tb] = createLocalPair();
  host.attach(ta);
  guest.attach(tb);
  await flush();
  expect(host.launch()).toBe(true);
  await flush();
  expect(guest.state.proposedSet?.gridSize).toBe(set.gridSize);
  expect(guest.gridSize).toBe(host.gridSize); // déjà connue pendant la revue du jeu
  guest.acceptProposedSet();
  await flush();
  const cat = catalogOf(set);
  host.setPlacement(randomPlacement(cat, { random: seededRandom(1) }));
  host.markReady();
  guest.setPlacement(randomPlacement(cat, { random: seededRandom(2) }));
  guest.markReady();
  await flush();
  return { host, guest, ta, tb };
}

describe('partie en ligne à une autre taille que 10', () => {
  it('14 × 14 : le jeu et sa taille passent à l’invité, un tir au dernier bord est joué', async () => {
    const { host, guest } = await onlineGame(sized(CLASSIC_SET, 14));
    expect(host.phase).toBe('playing');
    expect(guest.phase).toBe('playing');
    expect(guest.gridSize).toBe(14);
    expect(guest.catalog!.size).toBe(14);
    expect(guest.mySetHash).toBe(host.mySetHash);
    expect(host.isMyTurn).toBe(true);
    expect(host.shoot({ side: 'right', index: 14 })).toBe(false); // hors de la grille : refusé tout de suite
    expect(host.shoot({ side: 'right', index: 13 })).toBe(true);
    await flush();
    expect(host.state.log).toHaveLength(1);
    expect(guest.state.log).toHaveLength(1);
    expect(host.state.log[0].result).toEqual(guest.state.log[0].result);
  });

  it('6 × 6 : un tir hors de la grille envoyé par une app modifiée est refusé par la cible', async () => {
    const { host, guest, ta } = await onlineGame(sized(CLASSIC_SET, 6));
    expect(guest.gridSize).toBe(6);
    ta.send({ t: 'action', n: 0, target: 1, action: { kind: 'shot', edge: { side: 'top', index: 7 } } }, 1);
    await flush();
    expect(guest.state.log).toHaveLength(0);
    expect(host.shoot({ side: 'top', index: 5 })).toBe(true);
    await flush();
    expect(guest.state.log).toHaveLength(1);
  });

  it('deux tailles différentes ne peuvent pas jouer ensemble : l’empreinte du jeu diffère', async () => {
    const host = new PlayerSession(freshState('online', 0, 'Alice', newGameId(), sized(CLASSIC_SET, 12)), null, '', () => 0.1);
    const guest = new PlayerSession(freshState('online', 1, 'Bob', '', null));
    const [ta, tb] = createLocalPair();
    host.attach(ta);
    guest.attach(tb);
    await flush();
    host.launch();
    await flush();
    // L'invité annonce une empreinte de 10 × 10 (app modifiée ou ancienne) : l'hôte ne la prend pas pour la sienne.
    expect(setHash(CLASSIC_SET)).not.toBe(host.mySetHash);
    tb.send({ t: 'set-accept', hash: setHash(CLASSIC_SET) }, 0);
    await flush();
    expect(host.state.players[1].setHash).toBeNull();
    // seule l'acceptation du jeu de 12 × 12 compte
    guest.acceptProposedSet();
    await flush();
    expect(host.state.players[1].setHash).toBe(host.mySetHash);
    expect(guest.gridSize).toBe(12);
  });
});

describe('sauvegardes et historique sans taille : lus en 10', () => {
  function memoryStore(): KeyValueStore {
    const data = new Map<string, string>();
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  }

  it('une partie sauvegardée avec un jeu sans gridSize reprend en 10 × 10', () => {
    const store = memoryStore();
    const s = new PlayerSession(freshState('local', 0, 'A', newGameId(), CLASSIC_SET), store, 'k');
    s.persist();
    const again = PlayerSession.load(store, 'k')!;
    expect(again.gridSize).toBe(10);
    const big = new PlayerSession(freshState('local', 0, 'A', newGameId(), sized(CLASSIC_SET, 13)), store, 'k2');
    big.persist();
    expect(PlayerSession.load(store, 'k2')!.gridSize).toBe(13);
  });

  it('historique : positions vérifiées à la taille du jeu de la partie', () => {
    const turn = { n: 0, by: 0, target: 1, action: shot(12), result: { kind: 'shot', exit: { side: 'bottom', index: 12 }, colors: [] } };
    const view = { init: [{ pieceId: 'carre.rouge.1', r: 12, c: 3, rot: 0 }], snaps: [], rev: [], sec: {}, self: {} };
    const g = { id: 'g1', t: 1, mode: 'online', me: 0, names: ['A', 'B'], first: 0, win: 0, set: 'h', log: [turn], views: { '0': view } };
    expect(isHistGame(g, 14)).toBe(true);
    expect(isHistGame(g)).toBe(false); // sans taille (ancienne partie) : 10
    expect(isHistGame({ ...g, log: [] })).toBe(false); // placement en ligne 13 hors d'une grille de 10
    expect(isHistGame({ ...g, log: [], views: { '0': { ...view, init: [{ ...view.init[0], r: 9 }] } } })).toBe(true);
  });
});
