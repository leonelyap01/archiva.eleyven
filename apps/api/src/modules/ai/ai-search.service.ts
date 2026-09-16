import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { readFile } from 'node:fs/promises';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { ScopeService } from '../scope/scope.service';
import { expandQuery } from './thesaurus';
import { extractText } from './text-extract';

/** Délimiteurs des passages surlignés (convertis en surlignage par le web, sans HTML). */
export const MARK_START = '⟦';
export const MARK_END = '⟧';

export interface SearchHit {
  documentId: string;
  title: string;
  description: string | null;
  className: string;
  confidential: boolean;
  version: number;
  fileName: string;
  dossier: { id: string; reference: string; title: string };
  score: number;
  snippet: string;
  matchedIn: ('TITRE' | 'CONTENU')[];
}

/**
 * Recherche documentaire (CDC §19 « recherche dans la GED ») : plein texte français sans accents
 * sur le titre, la description, la classe et le contenu extrait de la dernière version, élargi par
 * le thésaurus foncier ; résultats classés et limités au périmètre et aux droits de l'utilisateur.
 */
@Injectable()
export class AiSearchService {
  private readonly logger = new Logger('IA-Recherche');

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly scope: ScopeService,
  ) {}

  /** Indexe les documents dont la dernière version n'est pas encore indexée. */
  async indexPending(limit = 200): Promise<number> {
    const pending = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT d.id FROM documents d
      JOIN LATERAL (SELECT v.id FROM document_versions v WHERE v."documentId" = d.id ORDER BY v.version DESC LIMIT 1) last ON TRUE
      LEFT JOIN ai_document_index i ON i."documentId" = d.id
      WHERE i."documentId" IS NULL OR i."versionId" <> last.id
      ORDER BY d."updatedAt" DESC
      LIMIT ${limit}`;
    let done = 0;
    for (const { id } of pending) {
      try {
        await this.indexDocument(id);
        done++;
      } catch (err) {
        this.logger.warn(`Indexation du document ${id} impossible : ${(err as Error).message}`);
      }
    }
    return done;
  }

  /**
   * Tirets, soulignés et barres sont traités comme des espaces (sinon « IA-2026 » devient le nombre « -2026 »
   * et les références « SIG-SG-2026-00012 » ne se retrouvent pas par leurs parties).
   */
  async indexDocument(documentId: string): Promise<void> {
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { id: true, dossierId: true, title: true, description: true, class: { select: { name: true, code: true } }, versions: { orderBy: { version: 'desc' }, take: 1, select: { id: true, fileName: true, mimeType: true, storageKey: true, comment: true } } },
    });
    const v = doc?.versions[0];
    if (!doc || !v) return;
    let extraction = { status: 'FAILED', text: '', method: 'none' };
    try {
      extraction = extractText(await readFile(this.storage.pathFor(v.storageKey)), v.mimeType, v.fileName);
    } catch {
      extraction = { status: 'FAILED', text: '', method: 'lecture' };
    }
    const head = [doc.title, doc.description ?? '', doc.class.name, doc.class.code, v.fileName.replace(/[_.-]+/g, ' '), v.comment ?? ''].join(' ');
    await this.prisma.$executeRaw`
      INSERT INTO ai_document_index ("documentId", "versionId", "dossierId", status, method, content, tsv, "indexedAt")
      VALUES (${doc.id}::uuid, ${v.id}::uuid, ${doc.dossierId}::uuid, ${extraction.status}, ${extraction.method}, ${extraction.text},
              setweight(to_tsvector('sigtaf_fr', translate(${head}, '-_/', '   ')), 'A') || setweight(to_tsvector('sigtaf_fr', translate(${extraction.text}, '-_/', '   ')), 'B'), now())
      ON CONFLICT ("documentId") DO UPDATE SET "versionId" = EXCLUDED."versionId", "dossierId" = EXCLUDED."dossierId", status = EXCLUDED.status,
        method = EXCLUDED.method, content = EXCLUDED.content, tsv = EXCLUDED.tsv, "indexedAt" = now()`;
  }

  async search(user: AuthUser, q: { q: string; dossierId?: string; classCode?: string; limit?: number }) {
    await this.indexPending(100);
    const expanded = expandQuery(q.q);
    if (!expanded.groups.length) return { query: q.q, expansions: [], total: 0, items: [] as SearchHit[], coverage: await this.coverage() };

    // tsquery : (alternatives en OU) combinées en ET ; expressions en phrase, mots isolés en préfixe.
    const groupSql = expanded.groups.map((g) =>
      Prisma.join(
        g.alternatives.map((alt) => (g.prefix ? Prisma.sql`to_tsquery('sigtaf_fr', ${`${alt}:*`})` : Prisma.sql`phraseto_tsquery('sigtaf_fr', ${alt})`)),
        ' || ',
      ),
    );
    const tsquery = Prisma.sql`(${Prisma.join(groupSql.map((g) => Prisma.sql`(${g})`), ' && ')})`;

    const scope = await this.scope.forUser(user);
    const visible = await this.prisma.dossier.findMany({ where: { AND: [this.scope.dossierWhere(scope, user), q.dossierId ? { id: q.dossierId } : {}] }, select: { id: true }, take: 100_000 });
    const ids = visible.map((d) => d.id);
    if (!ids.length) return { query: q.q, expansions: expanded.expansions, total: 0, items: [], coverage: await this.coverage() };
    const canConfidential = hasPermission(user, 'document.confidential');
    const limit = Math.min(50, q.limit ?? 20);

    const rows = await this.prisma.$queryRaw<{ documentId: string; title: string; description: string | null; className: string; confidential: boolean; version: number; fileName: string; dossierId: string; reference: string; dossierTitle: string; score: number; snippet: string; inTitle: boolean; inContent: boolean; total: bigint }[]>`
      WITH query AS (SELECT ${tsquery} AS tq)
      SELECT d.id AS "documentId", d.title, d.description, c.name AS "className", d.confidential, d."versionCount" AS version,
             v."fileName", o.id AS "dossierId", o.reference, o.title AS "dossierTitle",
             ts_rank_cd(i.tsv, query.tq, 32)::float8 AS score,
             ts_headline('sigtaf_fr', CASE WHEN i.content = '' THEN coalesce(d.description, d.title) ELSE i.content END, query.tq,
               ${`StartSel=${MARK_START}, StopSel=${MARK_END}, MaxWords=35, MinWords=12, MaxFragments=2, FragmentDelimiter=" … "`}) AS snippet,
             to_tsvector('sigtaf_fr', translate(d.title || ' ' || coalesce(d.description, ''), '-_/', '   ')) @@ query.tq AS "inTitle",
             to_tsvector('sigtaf_fr', translate(i.content, '-_/', '   ')) @@ query.tq AS "inContent",
             count(*) OVER () AS total
      FROM ai_document_index i
      CROSS JOIN query
      JOIN documents d ON d.id = i."documentId"
      JOIN document_classes c ON c.id = d."classId"
      JOIN dossiers o ON o.id = d."dossierId"
      JOIN document_versions v ON v.id = i."versionId"
      WHERE i.tsv @@ query.tq
        AND d."deletedAt" IS NULL
        AND d."dossierId" = ANY(${ids}::uuid[])
        AND (${canConfidential} OR d.confidential = false OR d."createdById" = ${user.id}::uuid)
        ${q.classCode ? Prisma.sql`AND c.code = ${q.classCode.toUpperCase()}` : Prisma.empty}
      ORDER BY score DESC, d."updatedAt" DESC
      LIMIT ${limit}`;

    const items: SearchHit[] = rows.map((r) => ({
      documentId: r.documentId,
      title: r.title,
      description: r.description,
      className: r.className,
      confidential: r.confidential,
      version: r.version,
      fileName: r.fileName,
      dossier: { id: r.dossierId, reference: r.reference, title: r.dossierTitle },
      score: Math.round(r.score * 1000) / 1000,
      snippet: r.snippet,
      matchedIn: [...(r.inTitle ? (['TITRE'] as const) : []), ...(r.inContent ? (['CONTENU'] as const) : [])],
    }));
    return { query: q.q, expansions: expanded.expansions, total: Number(rows[0]?.total ?? 0), items, coverage: await this.coverage() };
  }

  /** État de l'index (documents indexés, sans texte exploitable, non pris en charge). */
  async coverage() {
    const rows = await this.prisma.aiDocumentIndex.groupBy({ by: ['status'], _count: { _all: true } });
    const documents = await this.prisma.document.count({ where: { deletedAt: null } });
    return { documents, byStatus: Object.fromEntries(rows.map((r) => [r.status, r._count._all])) };
  }
}
