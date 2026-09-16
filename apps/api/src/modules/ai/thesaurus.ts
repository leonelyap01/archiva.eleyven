import { normalizeText } from './ai-stats';

/**
 * Thésaurus métier (foncier et topographie en Côte d'Ivoire) utilisé par la recherche documentaire :
 * une requête est élargie aux synonymes et sigles usuels. Chaque groupe est une liste d'expressions
 * équivalentes ; la correspondance se fait sans accents ni casse.
 */
export const THESAURUS: string[][] = [
  ['tf', 'titre foncier', 'titre de propriete'],
  ['acd', 'arrete de concession definitive', 'concession definitive'],
  ['acp', 'arrete de concession provisoire', 'concession provisoire'],
  ['cf', 'certificat foncier'],
  ['attestation villageoise', 'attestation coutumiere', 'attestation de propriete coutumiere'],
  ['lettre d attribution', 'lettre attribution', 'attribution'],
  ['pv', 'proces verbal', 'proces-verbal'],
  ['bornage', 'delimitation', 'implantation de bornes'],
  ['borne', 'repere', 'piquet'],
  ['leve', 'leve topographique', 'releve', 'plan topographique'],
  ['plan', 'croquis', 'extrait de plan', 'extrait topographique'],
  ['morcellement', 'division parcellaire', 'lotissement'],
  ['parcelle', 'terrain', 'lot', 'ilot'],
  ['superficie', 'surface', 'contenance', 'aire'],
  ['riverain', 'voisin', 'limitrophe'],
  ['cni', 'carte nationale d identite', 'piece d identite', 'identite'],
  ['rccm', 'registre du commerce'],
  ['ncc', 'numero de compte contribuable'],
  ['mairie', 'commune', 'collectivite'],
  ['sous prefecture', 'sous-prefecture', 'sous prefet'],
  ['gnss', 'gps', 'station totale', 'coordonnees'],
  ['facture', 'devis', 'honoraires'],
  ['rapport', 'compte rendu', 'note technique'],
];

const GROUPS = THESAURUS.map((g) => [...new Set(g.map(normalizeText))]);

export interface ExpandedQuery {
  /**
   * Groupes combinés en ET ; chaque groupe liste des alternatives combinées en OU
   * (expressions du thésaurus, ou mot isolé cherché en préfixe).
   */
  groups: { alternatives: string[]; prefix: boolean }[];
  /** Termes d'origine reconnus et synonymes ajoutés, pour l'explication des résultats. */
  expansions: { term: string; synonyms: string[] }[];
}

/**
 * Élargit une requête libre avec le thésaurus. Les expressions reconnues (les plus longues d'abord)
 * deviennent un groupe de synonymes ; les autres mots sont cherchés en préfixe.
 */
export function expandQuery(q: string): ExpandedQuery {
  let rest = ` ${normalizeText(q)} `;
  const groups: ExpandedQuery['groups'] = [];
  const expansions: ExpandedQuery['expansions'] = [];
  const candidates = GROUPS.flatMap((g, gi) => g.map((term) => ({ term, gi }))).sort((a, b) => b.term.length - a.term.length);
  const used = new Set<number>();
  for (const { term, gi } of candidates) {
    if (used.has(gi)) continue;
    const needle = ` ${term} `;
    if (!rest.includes(needle)) continue;
    rest = rest.replace(needle, ' ');
    used.add(gi);
    const synonyms = GROUPS[gi].filter((t) => t !== term);
    expansions.push({ term, synonyms });
    groups.push({ alternatives: [term, ...synonyms], prefix: false });
  }
  for (const w of rest.split(' ')) {
    if (w.length > 2 || /\d/.test(w)) groups.push({ alternatives: [w], prefix: w.length > 2 });
  }
  return { groups: groups.slice(0, 12), expansions };
}
