/** Modération des noms montrés à des inconnus : filtre de gros mots, longueur, noms par défaut. */
import { describe, expect, it } from 'vitest';
import { MAX_GAME_NAME, defaultGameName, gameNameError, hasProfanity, playerNameError, publicName, simplify } from './moderation';

describe('modération : forme simple', () => {
  it('retire accents et majuscules, défait les substitutions courantes', () => {
    expect(simplify('Élodie')).toBe('elodie');
    expect(simplify('C0NN4RD')).toBe('connard');
    expect(simplify('p@$$e')).toBe('passe');
    expect(simplify('la_flotte-de.Léa')).toBe('la flotte de lea');
  });
});

describe('modération : gros mots', () => {
  it('refuse les gros mots français et anglais, quels que soient les accents et la casse', () => {
    for (const bad of ['connard', 'Connard', 'CONNASSE', 'Enculé', 'ENCULÉS', 'putain', 'Salope', 'merde', 'fuck', 'FUCKING', 'Shit', 'bitch', 'asshole', 'nique ta mère', 'fils de pute', 'ta gueule', 'pédé', 'sale arabe', 'nigger']) {
      expect(hasProfanity(bad), bad).toBe(true);
    }
  });

  it('défait les substitutions courantes (0, 1, 3, 4, @, $…)', () => {
    for (const bad of ['c0nnard', 'conn4rd', 'c0nn@rd', 'p*ut3'.replace('*', ''), 'put@in', 'sh1t', 'f u c k', 'b1tch', 'enc*ulé'.replace('*', ''), 'm3rd3', '$alope', 'a$$hole']) {
      expect(hasProfanity(bad), bad).toBe(true);
    }
  });

  it('repère les lettres répétées, épelées ou séparées', () => {
    for (const bad of ['coooonnard', 'puuuute', 'p.u.t.e', 'c o n', 'c-o-n-n-a-r-d', 'fuuuuck', 'con_nard', 'pu tain', 'gros_connard_2000', 'xXfuckerXx']) {
      expect(hasProfanity(bad), bad).toBe(true);
    }
  });

  it('laisse passer les mots innocents qui contiennent ces lettres', () => {
    for (const ok of [
      'La flotte de Constance', 'Dispute navale', 'Les députés', 'Compute', 'Technique unique', 'Pique-nique', 'Habite ici', 'Calcul mental', 'Le recul', 'Cône de signalisation', 'L’as des as',
      'Salopette bleue', 'Violette', 'Le violon', 'Fichier', 'Assassin', 'Passe-partout', 'Cocktail', 'Scunthorpe', 'Fagot', 'Les copains', 'Léa', 'Loann', 'Matelot 42', 'Classe', 'Bassin', 'Suzanne', 'Team 1337', '',
    ]) {
      expect(hasProfanity(ok), ok).toBe(false);
    }
  });

  it('ne plante sur aucune entrée', () => {
    for (const x of [null, undefined, 42, {}, [], '   ', '🔥🔥🔥', 'a'.repeat(5000)]) expect(hasProfanity(x)).toBe(false);
  });
});

describe('modération : noms affichés et noms de partie', () => {
  it('un nom reçu grossier, vide ou truqué est remplacé ; un nom trop long est coupé', () => {
    expect(publicName('Léa', 20, 'Joueur')).toBe('Léa');
    expect(publicName('connard', 20, 'Joueur')).toBe('Joueur');
    expect(publicName('', 20, 'Joueur')).toBe('Joueur');
    expect(publicName(42, 20, 'Joueur')).toBe('Joueur');
    expect(publicName('  Capitaine   Crochet  ', 20, 'Joueur')).toBe('Capitaine Crochet');
    expect(publicName('x'.repeat(50), 20, 'Joueur')).toHaveLength(20);
    expect(publicName('Lé‮a\u0000', 20, 'Joueur')).toBe('Lé a');
    expect(publicName('<img src=x onerror=alert(1)>', 40, 'Joueur')).toBe('<img src=x onerror=alert(1)>'); // du texte, affiché comme du texte (jamais innerHTML)
  });

  it('nom de partie : 24 caractères au plus, non vide, sans gros mot', () => {
    expect(gameNameError('La flotte de Léa')).toBeNull();
    expect(gameNameError('   ')).toMatch(/nom/);
    expect(gameNameError('x'.repeat(MAX_GAME_NAME + 1))).toMatch(/24/);
    expect(gameNameError('x'.repeat(MAX_GAME_NAME))).toBeNull();
    expect(gameNameError('Partie de c0nnards')).toMatch(/pas accepté/);
  });

  it('prénom : exigé, et refusé s’il est grossier', () => {
    expect(playerNameError('Léa')).toBeNull();
    expect(playerNameError('')).toMatch(/prénom/);
    expect(playerNameError('Ducon')).toMatch(/pas accepté/);
  });

  it('nom proposé : « La flotte de {prénom} », toujours valide', () => {
    expect(defaultGameName('Léa')).toBe('La flotte de Léa');
    expect(defaultGameName('')).toBe('Ma flotte');
    expect(defaultGameName('connard')).toBe('Ma flotte');
    for (const n of ['Léa', 'Jean-Christophe Marie', 'x'.repeat(20), '']) expect(gameNameError(defaultGameName(n)), n).toBeNull();
  });
});
