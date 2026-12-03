import { BadRequestException } from '@nestjs/common';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';

/** Les versions citées (pièces déposées, décision, preuve de dépôt) appartiennent à la GED du dossier et ne sont pas supprimées. */
export async function assertVersionsInDossier(db: Tx | PrismaService, dossierId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const versions = await db.documentVersion.findMany({
    where: { id: { in: unique }, document: { dossierId, deletedAt: null } },
    select: { id: true, sha256: true, version: true, fileName: true, document: { select: { title: true } } },
  });
  if (versions.length !== unique.length) throw new BadRequestException({ error: 'DOCUMENT_NOT_IN_DOSSIER', message: 'Une des pièces citées n’appartient pas à la GED de ce dossier' });
  return versions;
}
