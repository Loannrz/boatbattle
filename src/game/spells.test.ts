import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { buildGrid, catalogOf, placementParts, sanitizeSpellConfig, spellDef, withNewSpells, SPELL_IDS, traceLaser, randomPlacement, seededRandom, validatePlacement, DEFAULT_SPELL_CONFIG } from '../engine';
import { PlayerSession, freshState, newGameId } from './session';
import { createLocalPair } from './transport';
import { isValidAction, isValidResult, parseMessage } from './protocol';

const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 1 };

/** Le premier tirage (qui commence) donne l'hôte, les suivants sont variés. */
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

describe('sorts', () => {
  it('l’invité reprend les réglages de l’hôte', async () => {
    const { guest } = await game();
    expect(guest.state.spellCfg.enabled).toBe(true);
    expect(guest.state.spellCfg.everyTurns).toBe(1);
  });

  it('un sort ciblé est calculé par le défenseur et remplace le tir', async () => {
    const { host, guest } = await game();
    host.state.spells.push('radar');
    expect(host.cast('radar', { axis: 'row', index: 0 })).toBe(true);
    await flush();
    const e = host.state.log[0];
    expect(e.result.kind === 'spell' && typeof e.result.count).toBe('number');
    expect(guest.state.log[0].action.kind).toBe('spell');
    expect(host.attackerOf(1)).toBe(1);
    // un sort gagné à chaque tour (everyTurns = 1)
    expect(host.state.spells.length).toBe(1);
  });

  it('un sort ne se lance pas sans l’avoir', async () => {
    const { host } = await game();
    expect(host.cast('radar', { axis: 'row', index: 0 })).toBe(false);
  });

  it('Gel : ne prend pas le tour, le lanceur joue deux fois de suite', async () => {
    const { host, guest } = await game();
    host.state.spells.push('freeze');
    host.cast('freeze');
    await flush();
    expect(host.attackerOf(1)).toBe(0);
    host.shoot({ side: 'top', index: 0 });
    await flush();
    expect(host.attackerOf(2)).toBe(0);
    host.shoot({ side: 'top', index: 1 });
    await flush();
    expect(host.attackerOf(3)).toBe(1);
    expect(guest.isMyTurn).toBe(true);
  });

  it('Renfort : le lanceur ajoute une pièce à SA grille, où il veut ; l’adversaire la voit dans son carnet', async () => {
    const { host, guest } = await game();
    const pick = cat.pieces[0];
    host.state.spells.push('addpiece');
    // un emplacement libre choisi par le lanceur
    const spotOk = (r: number, c: number) => validatePlacement([...host.state.placement, { pieceId: 'x0.' + pick.shape + '.' + pick.color, r, c, rot: 0 }], { ...cat, pieces: [...cat.pieces, { id: 'x0.' + pick.shape + '.' + pick.color, shape: pick.shape, color: pick.color }] }).length === 0;
    let spot: { r: number; c: number } | null = null;
    for (let r = 0; r < 10 && !spot; r++) for (let c = 0; c < 10 && !spot; c++) if (spotOk(r, c)) spot = { r, c };
    expect(spot).not.toBeNull();
    // emplacement invalide refusé (sort conservé)
    expect(host.cast('addpiece', { shape: pick.shape, color: pick.color }, { r: 50, c: 50, rot: 0 })).toBe(false);
    expect(host.state.spells).toContain('addpiece');
    expect(host.cast('addpiece', { shape: pick.shape, color: pick.color }, { ...spot!, rot: 0 })).toBe(true);
    await flush();
    expect(host.myPieces.length).toBe(cat.pieces.length + 1);
    expect(host.state.placement.length).toBe(cat.pieces.length + 1);
    expect(guest.piecesOf(0).length).toBe(cat.pieces.length + 1);
    expect(guest.myPieces.length).toBe(cat.pieces.length);
    expect(guest.state.placement.length).toBe(cat.pieces.length);
  });

  /** L'hôte coule `n` pièces de l'invité par des déclarations justes (le tour passe de l'un à l'autre). */
  async function sinkSome(host: PlayerSession, guest: PlayerSession, n: number) {
    for (const p of guest.state.placement.slice(0, n)) {
      if (!host.isMyTurn) {
        guest.shoot({ side: 'top', index: 0 });
        await flush();
      }
      const def = cat.pieces.find((d) => d.id === p.pieceId)!;
      host.claim({ color: def.color, shape: def.shape, cells: placementParts(p, cat) });
      await flush();
    }
  }

  const moved = (before: { pieceId: string }[], after: { pieceId: string }[]) => after.filter((p, i) => JSON.stringify(p) !== JSON.stringify(before[i])).map((p) => p.pieceId);

  it('Tempête publique : au plus 3 pièces vivantes bougent, les autres restent en place, tout le monde voit le nombre', async () => {
    const { host, guest } = await game();
    const before = guest.state.placement.map((p) => ({ ...p }));
    guest.state.spells.push('shuffle');
    if (!guest.isMyTurn) {
      host.shoot({ side: 'top', index: 1 });
      await flush();
    }
    expect(guest.cast('shuffle')).toBe(true);
    await flush();
    expect(moved(before, guest.state.placement).length).toBeLessThanOrEqual(3);
    expect(guest.state.placement.length).toBe(before.length);
    expect(validatePlacement(guest.state.placement, guest.catalog!, { requireAll: true }).length).toBe(0);
    const last = host.state.log[host.state.log.length - 1].action;
    expect(last).toEqual({ kind: 'spell', spell: 'shuffle', count: 3 });
    expect(isValidAction(last)).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'shuffle' })).toBe(true); // ancien journal sans compteur
    expect(isValidAction({ kind: 'spell', spell: 'shuffle', count: -1 })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'shuffle', count: 0 })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'shuffle', count: 4 })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'shuffle', count: 3 })).toBe(true);
  });

  it('Tempête : les pièces coulées restent coulées et à leur place, le carnet adverse et ses pièces coulées sont conservés', async () => {
    const { host, guest } = await game();
    const dead = guest.state.placement[0];
    await sinkSome(host, guest, 1);
    host.setNotes(1, { marks: { '0,0': 'x' }, guesses: [] });
    expect(host.oppSunk.length).toBe(1);
    const before = guest.state.placement.map((p) => ({ ...p }));
    guest.state.spells.push('shuffle');
    if (!guest.isMyTurn) {
      host.shoot({ side: 'top', index: 1 });
      await flush();
    }
    expect(guest.cast('shuffle')).toBe(true);
    await flush();
    expect(guest.state.placement.find((p) => p.pieceId === dead.pieceId)).toEqual(dead);
    expect(moved(before, guest.state.placement)).not.toContain(dead.pieceId);
    expect(guest.mySunk.has(dead.pieceId)).toBe(true);
    expect(host.oppSunk.length).toBe(1);
    expect(host.notesFor(1)).toEqual({ marks: { '0,0': 'x' }, guesses: [] });
  });

  it('Tempête avec moins de 3 pièces vivantes : seules celles-là bougent', async () => {
    const { host, guest } = await game();
    await sinkSome(host, guest, cat.pieces.length - 2);
    expect(guest.alivePlacement().length).toBe(2);
    const aliveIds = guest.alivePlacement().map((p) => p.pieceId);
    const before = guest.state.placement.map((p) => ({ ...p }));
    guest.state.spells.push('shuffle');
    if (!guest.isMyTurn) {
      host.shoot({ side: 'top', index: 1 });
      await flush();
    }
    expect(guest.cast('shuffle')).toBe(true);
    await flush();
    const ids = moved(before, guest.state.placement);
    for (const id of ids) expect(aliveIds).toContain(id);
    expect(guest.mySunk.size).toBe(cat.pieces.length - 2);
    expect(host.state.log[host.state.log.length - 1].action).toEqual({ kind: 'spell', spell: 'shuffle', count: 2 });
  });

  it('Salve, Rafale et Double tir fonctionnent', async () => {
    for (const [id, edges] of [
      ['salve', [0, 1, 2].map((index) => ({ side: 'top' as const, index }))],
      ['rafale', [3, 4, 5, 6, 7].map((index) => ({ side: 'left' as const, index }))],
      ['double', [{ side: 'top' as const, index: 0 }, { side: 'bottom' as const, index: 4 }]],
    ] as const) {
      const { host, guest } = await game();
      host.state.spells.push(id);
      expect(host.cast(id, { edges: [...edges] })).toBe(true);
      await flush();
      const r = host.state.log[0].result;
      expect(r.kind === 'spell' && r.shots?.length).toBe(edges.length);
      expect(guest.state.log[0].secret?.paths?.length).toBe(edges.length);
    }
    const { host } = await game();
    host.state.spells.push('salve');
    expect(host.cast('salve', { edges: [{ side: 'top', index: 0 }, { side: 'top', index: 2 }, { side: 'top', index: 3 }] })).toBe(false);
  });

  it('nouveaux sorts d’information : Loupe, Histogramme, Périmètre, Centre, Espion', async () => {
    const { host, guest } = await game();
    guest.state.spells.push('fog', 'decoy');
    for (const [id, params] of [
      ['loupe', { r: 9, c: 9 }],
      ['histo', { opt: 'row' }],
      ['ring', {}],
      ['center', {}],
      ['spy', {}],
    ] as const) {
      host.state.spells.push(id);
      expect(host.cast(id, params)).toBe(true);
      await flush();
      guest.shoot({ side: 'top', index: 0 });
      await flush();
    }
    const results = host.state.log.filter((e) => e.by === 0).map((e) => e.result);
    const loupe = results[0];
    expect(loupe.kind === 'spell' && loupe.cells?.length).toBe(4);
    const histo = results[1];
    expect(histo.kind === 'spell' && histo.counts?.reduce((a, b) => a + b, 0)).toBe(cat.pieces.reduce((n, p) => n + catalogOf(CLASSIC_SET).shapes[p.shape].parts.length, 0));
    const spy = results[4];
    expect(spy.kind === 'spell' && spy.count).toBeGreaterThanOrEqual(2);
  });

  it('Sabotage détruit un sort adverse sans le donner', async () => {
    const { host, guest } = await game();
    guest.state.spells.push('fog');
    host.state.spells.push('sabotage');
    host.cast('sabotage');
    await flush();
    expect(guest.state.spells).not.toContain('fog');
    expect(host.state.spells).not.toContain('fog');
  });

  it('Brume : le prochain tir traverse la grille comme si elle était vide, une seule fois', async () => {
    const { host, guest } = await game();
    // Un bord dont le vrai trajet touche une pièce ou ne ressort pas en face.
    const real = buildGrid(guest.state.placement, cat);
    const index = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].find((i) => {
      const res = traceLaser(real, { side: 'left', index: i });
      return res.hits.length > 0 && !(res.exit.side === 'right' && res.exit.index === i);
    });
    expect(index).toBeDefined();
    host.shoot({ side: 'top', index: 0 });
    await flush();
    guest.state.spells.push('fog');
    guest.cast('fog');
    await flush();
    host.shoot({ side: 'left', index: index! });
    await flush();
    const first = host.state.log[host.state.log.length - 1].result;
    expect(first.kind === 'shot' && first.colors).toEqual([]);
    expect(first.kind === 'shot' && first.exit).toEqual({ side: 'right', index: index! });
    expect(guest.state.fx.fog).toBe(false);
    guest.shoot({ side: 'top', index: 1 });
    await flush();
    host.shoot({ side: 'left', index: index! });
    await flush();
    const second = host.state.log[host.state.log.length - 1].result;
    const res = traceLaser(real, { side: 'left', index: index! });
    expect(second.kind === 'shot' && second.exit).toEqual(res.exit);
  });

  it('Brume couvre tous les tirs d’un Double tir', async () => {
    const { host, guest } = await game();
    host.shoot({ side: 'top', index: 0 });
    await flush();
    guest.state.spells.push('fog');
    guest.cast('fog');
    await flush();
    host.state.spells.push('double');
    expect(host.cast('double', { edges: [{ side: 'left', index: 2 }, { side: 'top', index: 3 }] })).toBe(true);
    await flush();
    const r = host.state.log[host.state.log.length - 1].result;
    expect(r.kind === 'spell' && r.shots?.map((s) => [s.exit, s.colors])).toEqual([
      [{ side: 'right', index: 2 }, []],
      [{ side: 'bottom', index: 3 }, []],
    ]);
    expect(guest.state.fx.fog).toBe(false);
  });

  it('Mirage n’existe plus', () => {
    expect(spellDef('mirage')).toBeUndefined();
    expect(SPELL_IDS).not.toContain('mirage');
    expect(sanitizeSpellConfig({ ...DEFAULT_SPELL_CONFIG, pool: ['fog', 'mirage'] })?.pool).toEqual(['fog']);
    expect(isValidResult({ kind: 'spell', spell: 'mirage' })).toBe(false);
  });

  it('Camouflage : la prochaine déclaration, même juste, est refusée', async () => {
    const { host, guest } = await game();
    host.shoot({ side: 'top', index: 0 });
    await flush();
    guest.state.spells.push('camouflage');
    guest.cast('camouflage');
    await flush();
    const p = guest.state.placement[0];
    const def = cat.pieces.find((d) => d.id === p.pieceId)!;
    host.claim({ color: def.color, shape: def.shape, cells: placementParts(p, cat) });
    await flush();
    const r = host.state.log[host.state.log.length - 1].result;
    expect(r.kind === 'claim' && r.ok).toBe(false);
    expect(guest.mySunk.size).toBe(0);
  });

  it('Pivot garde un placement valide', async () => {
    const { host } = await game();
    const before = JSON.stringify(host.state.placement);
    host.state.spells.push('pivot');
    const ok = host.cast('pivot');
    if (ok) expect(JSON.stringify(host.state.placement)).not.toBe(before);
    expect(validatePlacement(host.state.placement, host.catalog!, { requireAll: true }).length).toBe(0);
  });

  it('un sort secret n’apprend rien à l’adversaire', async () => {
    const { host, guest } = await game();
    host.state.spells.push('relocate');
    expect(host.cast('relocate')).toBe(true);
    await flush();
    expect(guest.state.log[0].action).toEqual({ kind: 'spell', spell: 'self' });
    expect(host.state.selfLog['0']).toBe('relocate');
    expect(validatePlacement(host.state.placement, host.catalog!, { requireAll: true }).length).toBe(0);
  });

  it('Résurrection publique : la pièce revient en jeu à un emplacement aléatoire secret, et peut être recoulée', async () => {
    const { host, guest } = await game();
    const p = guest.state.placement[0];
    const def = cat.pieces.find((d) => d.id === p.pieceId)!;
    const claim = { color: def.color, shape: def.shape, cells: placementParts(p, cat) };
    host.claim(claim);
    await flush();
    expect(guest.mySunk.has(p.pieceId)).toBe(true);
    expect(host.sunkClaimsOf(1).length).toBe(1);
    guest.state.spells.push('revive');
    expect(guest.cast('revive')).toBe(true);
    await flush();
    expect(guest.mySunk.has(p.pieceId)).toBe(false);
    expect(host.sunkClaimsOf(1).length).toBe(0); // plus coulée dans le carnet de l'adversaire
    const last = host.state.log[host.state.log.length - 1];
    expect(last.action.kind === 'spell' && last.action.spell).toBe('revive');
    expect(last.action.kind === 'spell' && last.action.cells).toEqual(claim.cells); // les anciennes cases, pas les nouvelles
    expect(validatePlacement(guest.state.placement, guest.catalog!, { requireAll: true }).length).toBe(0);
    // Le nouvel emplacement n'est pas annoncé : rien d'autre que les anciennes cases ne circule.
    const moved = guest.state.placement.find((x) => x.pieceId === p.pieceId)!;
    expect(JSON.stringify(last.action)).not.toContain(JSON.stringify(placementParts(moved, cat)));
    // Elle se recoule avec ses nouvelles cases.
    host.claim({ color: def.color, shape: def.shape, cells: placementParts(moved, cat) });
    await flush();
    const r = host.state.log[host.state.log.length - 1].result;
    expect(r.kind === 'claim' && r.ok).toBe(true);
    expect(host.sunkClaimsOf(1).length).toBe(1);
  });

  it('Résurrection : l’emplacement est toujours tiré au hasard (pas forcément l’ancien)', async () => {
    const spots = new Set<string>();
    for (let seed = 1; seed <= 6; seed++) {
      const host = new PlayerSession(freshState('online', 0, 'A', newGameId(), CLASSIC_SET, cfg), null, '', hostRandom());
      const guest = new PlayerSession(freshState('online', 1, 'B', '', null), null, '', seededRandom(seed * 31));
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
      const p = guest.state.placement[0];
      const def = cat.pieces.find((d) => d.id === p.pieceId)!;
      host.claim({ color: def.color, shape: def.shape, cells: placementParts(p, cat) });
      await flush();
      guest.state.spells.push('revive');
      expect(guest.cast('revive')).toBe(true);
      await flush();
      const moved = guest.state.placement.find((x) => x.pieceId === p.pieceId)!;
      spots.add(JSON.stringify(moved));
    }
    expect(spots.size).toBeGreaterThan(1);
  });

  it('on peut poser sur une pièce coulée, et la ressuscitée ne chevauche jamais une pièce à flot', async () => {
    const { host, guest } = await game();
    const dead = guest.state.placement[0];
    const def = cat.pieces.find((d) => d.id === dead.pieceId)!;
    host.claim({ color: def.color, shape: def.shape, cells: placementParts(dead, cat) });
    await flush();
    expect(guest.mySunk.has(dead.pieceId)).toBe(true);
    // Déménagement : les pièces à flot peuvent maintenant occuper la place de la pièce coulée
    for (let i = 0; i < 6; i++) {
      guest.state.spells.push('relocate');
      guest.cast('relocate');
      await flush();
      host.shoot({ side: 'top', index: 0 });
      await flush();
    }
    // la pièce coulée n'a pas bougé
    expect(JSON.stringify(guest.state.placement.find((p) => p.pieceId === dead.pieceId))).toBe(JSON.stringify(dead));
    guest.state.spells.push('revive');
    expect(guest.cast('revive')).toBe(true);
    await flush();
    expect(guest.mySunk.has(dead.pieceId)).toBe(false);
    expect(validatePlacement(guest.state.placement, guest.catalog!, { requireAll: true }).length).toBe(0);
  });

  it('une pièce posée sur une pièce coulée se déclare : juste = coulée, fausse = ratée', async () => {
    const { host, guest } = await game();
    const x = guest.state.placement[0];
    const xDef = cat.pieces.find((d) => d.id === x.pieceId)!;
    host.claim({ color: xDef.color, shape: xDef.shape, cells: placementParts(x, cat) });
    await flush();
    expect(guest.mySunk.has(x.pieceId)).toBe(true);
    // Y (une autre pièce à flot) vient se poser sur les cases de X, comme le ferait Déménagement.
    const xKeys = new Set(placementParts(x, cat).map((c) => `${c.r},${c.c}`));
    const alive = guest.alivePlacement();
    let y: (typeof alive)[number] | null = null;
    for (const cand of alive) {
      const others = alive.filter((p) => p.pieceId !== cand.pieceId);
      for (let r = -3; r < 12 && !y; r++)
        for (let c = -3; c < 12 && !y; c++)
          for (const rot of [0, 1, 2, 3] as const) {
            const moved = { ...cand, r, c, rot };
            if (!placementParts(moved, cat).some((p) => xKeys.has(`${p.r},${p.c}`))) continue;
            if (validatePlacement([...others, moved], cat).length === 0) {
              y = moved;
              break;
            }
          }
      if (y) break;
    }
    expect(y).not.toBeNull();
    guest.state.placement = guest.state.placement.map((p) => (p.pieceId === y!.pieceId ? y! : p));
    const yDef = cat.pieces.find((d) => d.id === y!.pieceId)!;
    const yCells = placementParts(y!, cat);
    expect(yCells.some((p) => xKeys.has(`${p.r},${p.c}`))).toBe(true);
    // Déclaration fausse au même endroit : ratée, rien de coulé en plus.
    const wrong = yDef.color === 'vert' ? 'bleu' : 'vert';
    while (!host.isMyTurn) {
      guest.shoot({ side: 'top', index: 0 });
      await flush();
    }
    expect(host.claim({ color: wrong, shape: yDef.shape, cells: yCells })).toBe(true);
    await flush();
    const miss = host.state.log[host.state.log.length - 1].result;
    expect(miss.kind === 'claim' && miss.ok).toBe(false);
    expect(host.sunkClaimsOf(1).length).toBe(1);
    // Retour au tour de l'hôte, puis déclaration juste : acceptée, Y coulée, deux pièces coulées superposées.
    while (!host.isMyTurn) {
      guest.shoot({ side: 'top', index: 0 });
      await flush();
    }
    expect(host.claim({ color: yDef.color, shape: yDef.shape, cells: yCells })).toBe(true);
    await flush();
    const hit = host.state.log[host.state.log.length - 1].result;
    expect(hit.kind === 'claim' && hit.ok).toBe(true);
    expect(guest.mySunk.has(y!.pieceId)).toBe(true);
    expect(host.sunkClaimsOf(1).length).toBe(2);
  });

  it('Résurrection impossible sans pièce coulée', async () => {
    const { host } = await game();
    host.state.spells.push('revive');
    expect(host.cast('revive')).toBe(false);
    expect(host.state.spells).toContain('revive');
  });

  it('Vol de sort : le sort change de main', async () => {
    const { host, guest } = await game();
    guest.state.spells.push('fog');
    host.state.spells.push('steal');
    host.cast('steal');
    await flush();
    expect(guest.state.spells).not.toContain('fog');
    expect(host.state.spells).toContain('fog');
  });

  it('Brume : le tir suivant ne révèle aucune couleur', async () => {
    const { host, guest } = await game();
    host.shoot({ side: 'top', index: 0 });
    await flush();
    guest.state.spells.push('fog');
    guest.cast('fog');
    await flush();
    for (let i = 0; i < 10; i++) {
      host.shoot({ side: 'left', index: i });
      await flush();
      const last = host.state.log[host.state.log.length - 1];
      if (last.result.kind === 'shot') expect(last.result.colors).toEqual([]);
      break;
    }
  });

  it('activité de l’adversaire : transmise, validée, effacée à la déconnexion', async () => {
    const { host, guest } = await game();
    guest.setActivity('notes');
    await flush();
    expect(host.activities[1]).toBe('notes');
    guest.setActivity('spell-pick');
    await flush();
    expect(host.activities[1]).toBe('spell-pick');
    expect(parseMessage({ t: 'activity', a: 'hack' })).toBeNull();
    expect(parseMessage({ t: 'activity', a: 'board' })).toEqual({ t: 'activity', a: 'board' });
    host.detach();
    host.attach(createLocalPair()[0]);
  });

  it('validation des messages de sort', () => {
    expect(isValidAction({ kind: 'spell', spell: 'radar', axis: 'row', index: 3 })).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'radar' })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'inconnu' })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'revive' })).toBe(false); // il manque la pièce ressuscitée
    expect(isValidAction({ kind: 'spell', spell: 'fog' })).toBe(false); // un sort secret ne s'envoie pas sous son nom
    expect(isValidAction({ kind: 'spell', spell: 'self' })).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'hidden' })).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'relay', who: 2 })).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'relay', who: 4 })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'skip' })).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'radar', count: 3 })).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'radar', count: -1 })).toBe(false);
    expect(isValidResult({ kind: 'spell', spell: 'addpiece', piece: { id: 'ok', shape: 's', color: 'red' } })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'salve', edges: [0, 1, 2].map((index) => ({ side: 'top', index })) })).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'rafale', edges: [0, 1, 2].map((index) => ({ side: 'top', index })) })).toBe(false);
    expect(parseMessage({ t: 'newgame', gameId: 'g', set: null, cfg: { enabled: 'oui' } })).toBeNull();
  });
});

describe('réglages de sorts enregistrés avant une nouveauté', () => {
  const old = { ...DEFAULT_SPELL_CONFIG, enabled: true, pool: SPELL_IDS.filter((id) => id !== 'front' && id !== 'radar') };
  it('sans liste de sorts connus : Tir de face est activé, Radar (désactivé par le joueur) le reste', () => {
    const cfg = withNewSpells(old, undefined);
    expect(cfg.pool).toContain('front');
    expect(cfg.pool).not.toContain('radar');
  });
  it('avec la liste de sorts connus : seuls les sorts inconnus de la liste sont ajoutés', () => {
    const known = SPELL_IDS.filter((id) => id !== 'front');
    expect(withNewSpells(old, known).pool).toContain('front');
    expect(withNewSpells({ ...old, pool: old.pool }, SPELL_IDS).pool).not.toContain('front'); // Tir de face connu et désactivé : reste désactivé
    expect(withNewSpells(old, SPELL_IDS).pool).toEqual(old.pool);
  });
});
