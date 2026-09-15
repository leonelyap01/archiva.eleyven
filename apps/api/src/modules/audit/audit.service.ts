import { Injectable } from '@nestjs/common';
import { Event, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { Pagination, paged, skipTake } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { ScopeService } from '../scope/scope.service';

export interface EventQuery extends Pagination {
  dossierId?: string;
  entityType?: string;
  entityId?: string;
  actorId?: string;
  eventType?: string;
  from?: Date;
  to?: Date;
}

@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  /** Recherche d'événements (E16), restreinte au périmètre de l'utilisateur (CA-10). */
  async search(user: AuthUser, q: EventQuery) {
    const scope = await this.scope.forUser(user);
    const and: Prisma.EventWhereInput[] = [
      q.dossierId ? { dossierId: q.dossierId } : {},
      q.entityType ? { entityType: q.entityType } : {},
      q.entityId ? { entityId: q.entityId } : {},
      q.actorId ? { actorId: q.actorId } : {},
      q.eventType ? { eventType: { startsWith: q.eventType } } : {},
      q.from ? { occurredAt: { gte: q.from } } : {},
      q.to ? { occurredAt: { lte: q.to } } : {},
    ];
    if (!scope.global) {
      const visible = await this.prisma.dossier.findMany({ where: this.scope.dossierWhere(scope, user), select: { id: true }, take: 5000 });
      and.push({ OR: [{ dossierId: { in: visible.map((d) => d.id) } }, { actorId: { in: scope.userIds } }] });
    }
    const where: Prisma.EventWhereInput = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.event.findMany({ where, orderBy: { seq: 'desc' }, ...skipTake(q) }),
      this.prisma.event.count({ where }),
    ]);
    return paged(await this.enrich(rows), total, q);
  }

  /** Chronologie complète d'un dossier (E05). */
  async timeline(dossierId: string) {
    const rows = await this.prisma.event.findMany({ where: { dossierId }, orderBy: { seq: 'asc' }, take: 5000 });
    return this.enrich(rows);
  }

  /** Vérification de l'intégrité de la chaîne d'empreintes (fonction SQL). */
  async verify() {
    const [row] = await this.prisma.$queryRaw<{ ok: boolean; checked: bigint; broken_seq: bigint | null }[]>`SELECT * FROM sigtaf_events_verify()`;
    return { ok: row.ok, checked: Number(row.checked), brokenSeq: row.broken_seq === null ? null : Number(row.broken_seq), verifiedAt: new Date() };
  }

  private async enrich(rows: Event[]) {
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((id): id is string => !!id))];
    const actors = await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: userPublicSelect });
    const byId = new Map(actors.map((a) => [a.id, a]));
    return rows.map((r) => ({
      id: r.id,
      seq: Number(r.seq),
      eventType: r.eventType,
      entityType: r.entityType,
      entityId: r.entityId,
      dossierId: r.dossierId,
      actor: r.actorId ? (byId.get(r.actorId) ?? { id: r.actorId }) : null,
      occurredAt: r.occurredAt,
      oldState: r.oldState,
      newState: r.newState,
      reason: r.reason,
      requestId: r.requestId,
      correlationId: r.correlationId,
      sessionId: r.sessionId,
      hash: r.hash,
      prevHash: r.prevHash,
    }));
  }
}
