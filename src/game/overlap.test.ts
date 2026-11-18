/**
 * Règle des superpositions : un joueur ne pose jamais lui-même une pièce sur une autre (vivante ou coulée,
 * Renfort compris). Seuls les sorts qui déplacent au hasard (Déménagement, Résurrection, Tempête, Pivot)
 * peuvent la poser sur une coulée. Les déclarations superposées sont permises : juste = coulée, fausse = ratée.
 */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, catalogOf, placementCells, placementParts, randomPlacement, seededRandom, validatePlacement, type Placement } from '../engine';
import { createLocalHub, createLocalPair } from './transport';
import { PlayerSession, freshState, newGameId } from './session';
import type { PlayerIndex } from './protocol';

const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

function hostRandom() {
  const rng = seededRandom(11);
  let first = true;
  return () => (first ? ((first = false), 0.1) : rng());
}

async function game() {
  const host = new PlayerSession(freshState('online', 0, 'A', newGameId(), CLASSIC_SET, cfg), null, '', hostRandom());
  const guest = new PlayerSession(freshState('online', 1, 'B', '', null), null, '', seededRandom(7));
  const [ta, tb] = createLocalPair();
  host.attach(ta);
  guest.attach(tb);
  await flush();
  host.launch();
  await flush();
  guest.acceptProposedSet();
  await flush();
  host.setPlacement(randomPlacement(cat, { random: seededRandom(1) }));
  host.markReady();
  guest.setPlacement(randomPlacement(cat, { random: seededRandom(2) }));
  guest.markReady();
  await flush();
  return { host, guest };
}

const keys = (p: Placement, catalog = cat) => placementCells(p, catalog).map((c) => `${c.r},${c.c}`);
const overlap = (a: Placement, b: Placement, catalog = cat) => {
  const k = new Set(keys(b, catalog));
  return keys(a, catalog).some((x) => k.has(x));
};
const defOf = (p: Placement) => cat.pieces.find((d) => d.id === p.pieceId)!;
const claimOf = (p: Placement, color = defOf(p).color) => ({ color, shape: defOf(p).shape, cells: placementParts(p, cat) });
const otherColor = (c: string) => (c === 'vert' ? 'bleu' : 'vert');

/** Laisse jouer les autres (tirs dans le vide) jusqu'à ce que ce soit le tour de `who`. */
async function waitTurn(all: PlayerSession[], who: PlayerSession) {
  let guard = 0;
  while (!who.isMyTurn && guard++ < 20) {
    const cur = all.find((s) => s.isMyTurn);
    if (!cur) break;
    const target = (cur.state.me === 0 ? 1 : 0) as PlayerIndex;
    cur.shoot({ side: 'top', index: guard % 10 }, all.length > 2 && target === who.state.me ? ((target + 1) % all.length as PlayerIndex) : target);
    await flush();
  }
  expect(who.isMyTurn).toBe(true);
}

/** `attacker` coule la première pièce de `owner` (déclaration juste). */
async function sink(all: PlayerSession[], attacker: PlayerSession, owner: PlayerSession): Promise<Placement> {
  const x = owner.state.placement.find((p) => !owner.mySunk.has(p.pieceId))!;
  await waitTurn(all, attacker);
  expect(attacker.claim(claimOf(x), owner.state.me)).toBe(true);
  await flush();
  expect(owner.mySunk.has(x.pieceId)).toBe(true);
  return x;
}

/** Joue `spell` chez `owner` jusqu'à ce qu'une pièce vivante recouvre une case de `x` (hasard réel). */
async function untilOverlap(all: PlayerSession[], owner: PlayerSession, spell: string, x: Placement): Promise<Placement> {
  for (let i = 0; i < 400; i++) {
    const y = owner.alivePlacement().find((p) => overlap(p, x));
    if (y) return y;
    await waitTurn(all, owner);
    owner.state.spells.push(spell);
    owner.cast(spell);
    await flush();
  }
  throw new Error('aucun recouvrement obtenu');
}

describe('superpositions : sorts au hasard et déclarations', () => {
  it('Déménagement sur une coulée : X reste coulée ; déclaration fausse de Y ratée, juste coulée, X intacte, X redéclarée refusée', async () => {
    const { host: a, guest: b } = await game();
    const all = [a, b];
    const x = await sink(all, a, b);
    const y = await untilOverlap(all, b, 'relocate', x);
    expect(y.pieceId).not.toBe(x.pieceId);
    // X n'a pas bougé et reste coulée
    expect(JSON.stringify(b.state.placement.find((p) => p.pieceId === x.pieceId))).toBe(JSON.stringify(x));
    expect(b.mySunk.has(x.pieceId)).toBe(true);
    const sunkBefore = JSON.stringify(a.sunkClaimsOf(1));
    expect(a.sunkClaimsOf(1).length).toBe(1);

    // fausse couleur : ratée, Y n'est pas coulée, rien ne change
    await waitTurn(all, a);
    expect(a.claim(claimOf(y, otherColor(defOf(y).color)))).toBe(true);
    await flush();
    const miss = a.state.log[a.state.log.length - 1].result;
    expect(miss.kind === 'claim' && miss.ok).toBe(false);
    expect(b.mySunk.has(y.pieceId)).toBe(false);
    expect(JSON.stringify(a.sunkClaimsOf(1))).toBe(sunkBefore);

    // X redéclarée à sa place : déjà coulée, refusée
    await waitTurn(all, a);
    expect(a.claim(claimOf(x))).toBe(true);
    await flush();
    const again = a.state.log[a.state.log.length - 1].result;
    expect(again.kind === 'claim' && again.ok).toBe(false);
    expect(a.sunkClaimsOf(1).length).toBe(1);

    // Y exactement juste : coulée ; X et Y coulées, X n'a pas bougé
    await waitTurn(all, a);
    expect(a.claim(claimOf(y))).toBe(true);
    await flush();
    const hit = a.state.log[a.state.log.length - 1].result;
    expect(hit.kind === 'claim' && hit.ok).toBe(true);
    expect(b.mySunk.has(y.pieceId)).toBe(true);
    expect(b.mySunk.has(x.pieceId)).toBe(true);
    const sunk = a.sunkClaimsOf(1);
    expect(sunk.length).toBe(2);
    const cellsKey = (c: { cells: { r: number; c: number }[] }) => c.cells.map((k) => `${k.r},${k.c}`).sort().join('|');
    expect(sunk.map(cellsKey)).toContain(cellsKey(claimOf(x)));
    expect(sunk.map(cellsKey)).toContain(cellsKey(claimOf(y)));
    expect(JSON.stringify(b.state.placement.find((p) => p.pieceId === x.pieceId))).toBe(JSON.stringify(x));
  });

  it('Résurrection : la pièce qui revient peut tomber sur une AUTRE coulée, qui reste coulée et se déclare par-dessus', async () => {
    const { host: a, guest: b } = await game();
    const all = [a, b];
    const x = await sink(all, a, b);
    // une deuxième pièce coulée Z, pour que la Résurrection (au hasard parmi les coulées) puisse la recouvrir
    const z = b.state.placement.find((p) => !b.mySunk.has(p.pieceId))!;
    await waitTurn(all, a);
    expect(a.claim(claimOf(z))).toBe(true);
    await flush();
    expect(a.sunkClaimsOf(1).length).toBe(2);
    let found = null as { revived: Placement; still: Placement } | null;
    for (let i = 0; i < 400 && !found; i++) {
      await waitTurn(all, b);
      // on remet la pièce coulée en jeu au hasard ; si elle ne recouvre rien, on la recoule et on recommence
      b.state.spells.push('revive');
      if (!b.cast('revive')) break;
      await flush();
      const alive = b.alivePlacement();
      for (const r of alive) {
        const sunkOther = b.state.placement.find((p) => b.mySunk.has(p.pieceId) && overlap(p, r));
        if (sunkOther) found = { revived: r, still: sunkOther };
      }
      if (!found) {
        const back = b.state.placement.find((p) => !b.mySunk.has(p.pieceId) && [x.pieceId, z.pieceId].includes(p.pieceId));
        if (!back) break;
        await waitTurn(all, a);
        expect(a.claim(claimOf(back))).toBe(true);
        await flush();
      }
    }
    expect(found).toBeTruthy(); // le hasard (graines fixes) doit donner une Résurrection sur une AUTRE coulée
    if (!found) throw new Error('aucune Résurrection sur une autre coulée avec ces graines');
    expect(b.mySunk.has(found.still.pieceId)).toBe(true);
    const before = a.sunkClaimsOf(1).length;
    await waitTurn(all, a);
    expect(a.claim(claimOf(found.revived))).toBe(true);
    await flush();
    expect(b.mySunk.has(found.revived.pieceId)).toBe(true);
    expect(b.mySunk.has(found.still.pieceId)).toBe(true);
    expect(a.sunkClaimsOf(1).length).toBe(before + 1);
  });

  it('Tempête : une pièce déplacée peut recouvrir une coulée, qui reste coulée et en place', async () => {
    const { host: a, guest: b } = await game();
    const all = [a, b];
    const x = await sink(all, a, b);
    const y = await untilOverlap(all, b, 'shuffle', x);
    expect(b.mySunk.has(x.pieceId)).toBe(true);
    expect(JSON.stringify(b.state.placement.find((p) => p.pieceId === x.pieceId))).toBe(JSON.stringify(x));
    await waitTurn(all, a);
    expect(a.claim(claimOf(y))).toBe(true);
    await flush();
    expect(b.mySunk.has(y.pieceId)).toBe(true);
    expect(a.sunkClaimsOf(1).length).toBe(2);
  });

  it('Renfort : refusé sur une pièce coulée, refusé sur une pièce vivante, accepté sur une case libre', async () => {
    const { host: a, guest: b } = await game();
    const all = [a, b];
    const x = await sink(all, b, a); // X est une pièce d'A, coulée par B
    await waitTurn(all, a);
    const pick = cat.pieces[0];
    const def = { id: `x${a.state.log.length}.${pick.shape}.${pick.color}`, shape: pick.shape, color: pick.color };
    const catX = { ...cat, pieces: [...cat.pieces, def] };
    const cand = (r: number, c: number, rot: 0 | 1 | 2 | 3): Placement => ({ pieceId: def.id, r, c, rot });
    let onSunk: Placement | null = null;
    let onAlive: Placement | null = null;
    let free: Placement | null = null;
    for (let r = 0; r < 10; r++)
      for (let c = 0; c < 10; c++)
        for (const rot of [0, 1, 2, 3] as const) {
          const p = cand(r, c, rot);
          if (placementCells(p, catX).some((k) => k.r < 0 || k.c < 0 || k.r > 9 || k.c > 9)) continue;
          const alive = a.alivePlacement();
          const okAgainstAlive = validatePlacement([...alive, p], catX).length === 0;
          if (okAgainstAlive && overlap(p, x, catX) && !onSunk) onSunk = p; // l'ancien code l'acceptait
          if (okAgainstAlive && !overlap(p, x, catX) && !free && a.state.placement.every((q) => !overlap(p, q, catX))) free = p;
          if (!okAgainstAlive && !overlap(p, x, catX) && !onAlive && alive.some((q) => overlap(p, q, catX))) onAlive = p;
        }
    expect([!!onSunk, !!onAlive, !!free]).toEqual([true, true, true]);
    a.state.spells.push('addpiece');
    const at = (p: Placement) => ({ r: p.r, c: p.c, rot: p.rot });
    expect(a.cast('addpiece', { shape: pick.shape, color: pick.color }, at(onSunk!))).toBe(false);
    expect(a.state.spells).toContain('addpiece');
    expect(a.cast('addpiece', { shape: pick.shape, color: pick.color }, at(onAlive!))).toBe(false);
    expect(a.state.spells).toContain('addpiece');
    expect(a.state.placement.length).toBe(cat.pieces.length);
    expect(a.cast('addpiece', { shape: pick.shape, color: pick.color }, at(free!))).toBe(true);
    expect(a.state.placement.length).toBe(cat.pieces.length + 1);
    expect(a.state.spells).not.toContain('addpiece');
  });

  it('Renfort : refusé sur une coulée même quand une vivante la recouvre déjà (après Déménagement)', async () => {
    const { host: a, guest: b } = await game();
    const all = [a, b];
    const x = await sink(all, a, b);
    await untilOverlap(all, b, 'relocate', x);
    await waitTurn(all, b);
    const n = b.state.log.length;
    // on cherche, parmi toutes les pièces du jeu, une pose qui recouvre X sans toucher aucune vivante
    let pick = cat.pieces[0];
    let spot: Placement | null = null;
    for (const cand of cat.pieces) {
      if (spot) break;
      const id = `x${n}.${cand.shape}.${cand.color}`;
      const catX = { ...cat, pieces: [...cat.pieces, { id, shape: cand.shape, color: cand.color }] };
      for (let r = 0; r < 10 && !spot; r++)
        for (let c = 0; c < 10 && !spot; c++) {
          const p: Placement = { pieceId: id, r, c, rot: 0 };
          if (placementCells(p, catX).every((k) => k.r < 10 && k.c < 10) && overlap(p, x, catX) && validatePlacement([...b.alivePlacement(), p], catX).length === 0) {
            spot = p;
            pick = cand;
          }
        }
    }
    expect(spot).toBeTruthy(); // sinon le scénario (recouvrir X sans vivante) n'existe pas avec ces graines
    if (!spot) return;
    b.state.spells.push('addpiece');
    expect(b.cast('addpiece', { shape: pick.shape, color: pick.color }, { r: spot.r, c: spot.c, rot: 0 })).toBe(false);
  });

  it('déclaration superposée fausse quand rien ne se trouve dessous : ratée', async () => {
    const { host: a, guest: b } = await game();
    const all = [a, b];
    const x = await sink(all, a, b);
    const alive = b.alivePlacement();
    // une pièce à flot (autre que X) « posée » sur X, à un endroit où aucune pièce vivante n'est vraiment
    const other = alive[0];
    const dv = defOf(other);
    let fake: Placement | null = null;
    for (let r = 0; r < 10 && !fake; r++)
      for (let c = 0; c < 10 && !fake; c++)
        for (const rot of [0, 1, 2, 3] as const) {
          const p: Placement = { pieceId: other.pieceId, r, c, rot };
          if (placementCells(p, cat).some((k) => k.r > 9 || k.c > 9)) continue;
          if (overlap(p, x) && alive.every((q) => !overlap(p, q))) {
            fake = p;
            break;
          }
        }
    expect(fake).not.toBeNull();
    await waitTurn(all, a);
    expect(a.claim({ color: dv.color, shape: dv.shape, cells: placementParts(fake!, cat) })).toBe(true);
    await flush();
    const res = a.state.log[a.state.log.length - 1].result;
    expect(res.kind === 'claim' && res.ok).toBe(false);
    expect(a.sunkClaimsOf(1).length).toBe(1);
    expect(b.mySunk.has(other.pieceId)).toBe(false);
  });

  it('à trois joueurs : C voit Y coulée et X toujours coulée après la déclaration juste de A', async () => {
    const hub = createLocalHub(3);
    const names = ['Ana', 'Bo', 'Cy'];
    const hostRng = (() => {
      let used = false;
      const rng = seededRandom(5);
      return () => (used ? rng() : ((used = true), 0.5 / 3));
    })();
    const ss = [new PlayerSession(freshState('online', 0, names[0], newGameId(), CLASSIC_SET, cfg), null, '', hostRng)];
    for (let i = 1; i < 3; i++) ss.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), null, '', seededRandom(100 + i)));
    ss.forEach((s, i) => s.attach(hub.ports[i]));
    await flush();
    expect(ss[0].launch()).toBe(true);
    await flush();
    for (let i = 1; i < 3; i++) ss[i].acceptProposedSet();
    await flush();
    ss.forEach((s, i) => {
      s.setPlacement(randomPlacement(cat, { random: seededRandom(10 + i) }));
      s.markReady();
    });
    await flush();
    const [a, b, c] = ss;
    const x = b.state.placement[0];
    expect(a.isMyTurn).toBe(true);
    expect(a.claim(claimOf(x), 1)).toBe(true);
    await flush();
    expect(b.mySunk.has(x.pieceId)).toBe(true);
    let y: Placement | null = null;
    for (let i = 0; i < 400 && !y; i++) {
      y = b.alivePlacement().find((p) => overlap(p, x)) ?? null;
      if (y) break;
      let guard = 0;
      while (!b.isMyTurn && guard++ < 6) {
        const cur = ss.find((s) => s.isMyTurn)!;
        cur.shoot({ side: 'top', index: guard }, (cur.state.me === 2 ? 0 : cur.state.me === 0 ? 2 : 0) as PlayerIndex);
        await flush();
      }
      b.state.spells.push('relocate');
      b.cast('relocate');
      await flush();
    }
    expect(y).not.toBeNull();
    let guard = 0;
    while (!a.isMyTurn && guard++ < 6) {
      const cur = ss.find((s) => s.isMyTurn)!;
      cur.shoot({ side: 'top', index: guard }, (cur.state.me === 2 ? 0 : cur.state.me === 0 ? 2 : 0) as PlayerIndex);
      await flush();
    }
    expect(a.claim(claimOf(y!), 1)).toBe(true);
    await flush();
    const ids = (s: PlayerSession) => s.sunkClaimsOf(1).map((k) => k.cells.map((q) => `${q.r},${q.c}`).sort().join('|'));
    const want = [claimOf(x), claimOf(y!)].map((k) => k.cells.map((q) => `${q.r},${q.c}`).sort().join('|'));
    for (const s of [a, c]) {
      expect(s.sunkClaimsOf(1).length).toBe(2);
      for (const w of want) expect(ids(s)).toContain(w);
    }
    expect(b.mySunk.has(x.pieceId) && b.mySunk.has(y!.pieceId)).toBe(true);
  });
});
