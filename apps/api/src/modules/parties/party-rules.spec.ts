import { compactId, compactName, compactPhone, missingProofs, partyCode, requiredProofs } from './party-rules';

describe('parties (CDC v2.2 EF-FO-04)', () => {
  it('exige les justificatifs selon le rôle et la nature', () => {
    expect(requiredProofs('PERSONNE_PHYSIQUE', 'PROPRIETAIRE').map((r) => r.anyOf)).toEqual([['PIECE_IDENTITE']]);
    expect(requiredProofs('PERSONNE_PHYSIQUE', 'MANDATAIRE').map((r) => r.anyOf)).toEqual([['PIECE_IDENTITE'], ['PROCURATION']]);
    expect(requiredProofs('PERSONNE_PHYSIQUE', 'AYANT_DROIT').map((r) => r.anyOf)).toEqual([['PIECE_IDENTITE'], ['ACTE_NOTORIETE', 'JUGEMENT_HEREDITE']]);
    expect(requiredProofs('PERSONNE_MORALE', 'DEMANDEUR').map((r) => r.anyOf)).toEqual([['RCCM', 'STATUTS']]);
    expect(requiredProofs('PERSONNE_PHYSIQUE', 'RIVERAIN')).toEqual([]);
  });

  it('calcule les justificatifs manquants', () => {
    const now = new Date('2026-12-02T10:00:00Z');
    expect(missingProofs('PERSONNE_PHYSIQUE', 'AYANT_DROIT', [{ kind: 'PIECE_IDENTITE' }, { kind: 'JUGEMENT_HEREDITE' }], null, now)).toEqual([]);
    expect(missingProofs('PERSONNE_PHYSIQUE', 'AYANT_DROIT', [{ kind: 'PIECE_IDENTITE' }], null, now).map((r) => r.label)).toEqual(['Acte de notoriété ou jugement d’hérédité']);
    // pièce expirée
    expect(missingProofs('PERSONNE_PHYSIQUE', 'PROPRIETAIRE', [{ kind: 'PIECE_IDENTITE', validUntil: new Date('2026-12-01') }], null, now)).toHaveLength(1);
    expect(missingProofs('PERSONNE_PHYSIQUE', 'PROPRIETAIRE', [{ kind: 'PIECE_IDENTITE', validUntil: new Date('2026-12-02') }], null, now)).toHaveLength(0);
    // procuration donnée pour un autre rôle
    expect(missingProofs('PERSONNE_PHYSIQUE', 'MANDATAIRE', [{ kind: 'PIECE_IDENTITE' }, { kind: 'PROCURATION', dossierPartyId: 'a' }], 'b', now).map((r) => r.anyOf)).toEqual([['PROCURATION']]);
    expect(missingProofs('PERSONNE_PHYSIQUE', 'MANDATAIRE', [{ kind: 'PIECE_IDENTITE' }, { kind: 'PROCURATION', dossierPartyId: 'b' }], 'b', now)).toEqual([]);
  });

  it('normalise les identifiants pour la détection des doublons', () => {
    expect(partyCode(7)).toBe('PT-000007');
    expect(compactId(' ci-0012 345 ')).toBe('CI0012345');
    expect(compactPhone('+225 07 07 12 34 56')).toBe('0707123456');
    expect(compactPhone('07.07.12.34.56')).toBe('0707123456');
    expect(compactName('  Koné   Aïcha ')).toBe('KONE AICHA');
  });
});
