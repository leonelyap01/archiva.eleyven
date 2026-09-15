import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ClientType, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Pagination, paged, skipTake } from '../../common/validation/zod';

type ListQuery = Pagination & { q?: string; active?: boolean };

function genCode(prefix: string): string {
  return `${prefix}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function nameFilter(q?: string, active?: boolean) {
  return {
    ...(active === undefined ? {} : { deactivatedAt: active ? null : { not: null } }),
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { code: { contains: q.toUpperCase() } }] } : {}),
  };
}

@Injectable()
export class ReferentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
  ) {}

  // --- Clients ---------------------------------------------------------------

  async listClients(q: ListQuery) {
    const where: Prisma.ClientWhereInput = {
      ...(q.active === undefined ? {} : { deactivatedAt: q.active ? null : { not: null } }),
      ...(q.q
        ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { firstName: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q.toUpperCase() } }, { phone: { contains: q.q } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.client.findMany({ where, orderBy: { name: 'asc' }, include: { _count: { select: { dossiers: true } } }, ...skipTake(q) }),
      this.prisma.client.count({ where }),
    ]);
    return paged(items, total, q);
  }

  async getClient(id: string) {
    const client = await this.prisma.client.findUnique({
      where: { id },
      include: { dossiers: { select: { id: true, reference: true, title: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 20 } },
    });
    if (!client) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Client introuvable' });
    return client;
  }

  createClient(input: { code?: string; type: ClientType; name: string } & Record<string, unknown>) {
    return this.createTracked('client', 'CLIENT', { ...input, code: input.code ?? genCode('CL') });
  }
  updateClient(id: string, patch: Record<string, unknown>) {
    return this.updateTracked('client', 'CLIENT', id, patch);
  }

  // --- Partenaires / apporteurs ----------------------------------------------

  async listPartners(q: ListQuery) {
    const where = nameFilter(q.q, q.active);
    const [items, total] = await Promise.all([
      this.prisma.partner.findMany({ where, orderBy: { name: 'asc' }, include: { _count: { select: { origins: true } } }, ...skipTake(q) }),
      this.prisma.partner.count({ where }),
    ]);
    return paged(items, total, q);
  }
  createPartner(input: { code?: string; name: string } & Record<string, unknown>) {
    return this.createTracked('partner', 'PARTNER', { ...input, code: input.code ?? genCode('PA') });
  }
  updatePartner(id: string, patch: Record<string, unknown>) {
    return this.updateTracked('partner', 'PARTNER', id, patch);
  }

  async listReferrers(q: ListQuery) {
    const where = nameFilter(q.q, q.active);
    const [items, total] = await Promise.all([
      this.prisma.referrer.findMany({ where, orderBy: { name: 'asc' }, include: { _count: { select: { origins: true } } }, ...skipTake(q) }),
      this.prisma.referrer.count({ where }),
    ]);
    return paged(items, total, q);
  }
  createReferrer(input: { code?: string; name: string } & Record<string, unknown>) {
    return this.createTracked('referrer', 'REFERRER', { ...input, code: input.code ?? genCode('AP') });
  }
  updateReferrer(id: string, patch: Record<string, unknown>) {
    return this.updateTracked('referrer', 'REFERRER', id, patch);
  }

  // --- Prestations -----------------------------------------------------------

  listServiceTypes() {
    return this.prisma.serviceType.findMany({
      orderBy: { name: 'asc' },
      include: { checklistItems: { orderBy: { position: 'asc' } }, workflowTemplate: { select: { id: true, code: true, name: true } } },
    });
  }

  async createServiceType(input: { checklist?: { label: string; mandatory: boolean; position: number }[] } & Record<string, unknown>) {
    const { checklist, ...data } = input;
    return this.prisma.$transaction(async (tx) => {
      const st = await tx.serviceType.create({
        data: { ...(data as Prisma.ServiceTypeUncheckedCreateInput), checklistItems: { create: checklist ?? [] } },
        include: { checklistItems: { orderBy: { position: 'asc' } } },
      });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'SERVICE_TYPE', entityId: st.id, newState: { code: st.code, name: st.name, checklist } });
      return st;
    });
  }

  async updateServiceType(id: string, input: { checklist?: { label: string; mandatory: boolean; position: number }[] } & Record<string, unknown>) {
    const before = await this.prisma.serviceType.findUnique({ where: { id }, include: { checklistItems: true } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Prestation introuvable' });
    const { checklist, ...data } = input;
    const diff = diffStates(before as unknown as Record<string, unknown>, data);
    return this.prisma.$transaction(async (tx) => {
      if (checklist) {
        await tx.serviceChecklistItem.deleteMany({ where: { serviceTypeId: id } });
        await tx.serviceChecklistItem.createMany({ data: checklist.map((c) => ({ ...c, serviceTypeId: id })) });
      }
      const st = await tx.serviceType.update({ where: { id }, data: data as Prisma.ServiceTypeUncheckedUpdateInput, include: { checklistItems: { orderBy: { position: 'asc' } } } });
      await this.events.append(tx, {
        eventType: EventTypes.ADMIN_UPDATED,
        entityType: 'SERVICE_TYPE',
        entityId: id,
        oldState: { ...diff.old, ...(checklist ? { checklist: before.checklistItems.map((c) => c.label) } : {}) },
        newState: { ...diff.new, ...(checklist ? { checklist: checklist.map((c) => c.label) } : {}) },
      });
      return st;
    });
  }

  // --- Workflows -------------------------------------------------------------

  listWorkflowTemplates() {
    return this.prisma.workflowTemplate.findMany({ orderBy: { code: 'asc' }, include: { steps: { orderBy: { position: 'asc' } }, _count: { select: { serviceTypes: true } } } });
  }

  async createWorkflowTemplate(input: { code: string; name: string; description?: string | null; active: boolean; steps: Prisma.WorkflowStepTemplateCreateWithoutTemplateInput[] }) {
    assertPositions(input.steps);
    return this.prisma.$transaction(async (tx) => {
      const wf = await tx.workflowTemplate.create({
        data: { code: input.code, name: input.name, description: input.description ?? null, active: input.active, steps: { create: input.steps } },
        include: { steps: { orderBy: { position: 'asc' } } },
      });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'WORKFLOW_TEMPLATE', entityId: wf.id, newState: { code: wf.code, steps: wf.steps.map((s) => s.code) } });
      return wf;
    });
  }

  /** Remplace les étapes du modèle ; les dossiers existants conservent leur propre copie d'étapes. */
  async replaceWorkflowSteps(id: string, steps: Prisma.WorkflowStepTemplateCreateWithoutTemplateInput[]) {
    assertPositions(steps);
    const before = await this.prisma.workflowTemplate.findUnique({ where: { id }, include: { steps: true } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Modèle de workflow introuvable' });
    return this.prisma.$transaction(async (tx) => {
      // Les étapes déjà instanciées sont détachées (templateStepId → null) plutôt que supprimées.
      await tx.dossierStep.updateMany({ where: { templateStep: { templateId: id } }, data: { templateStepId: null } });
      await tx.workflowStepTemplate.deleteMany({ where: { templateId: id } });
      const wf = await tx.workflowTemplate.update({ where: { id }, data: { steps: { create: steps } }, include: { steps: { orderBy: { position: 'asc' } } } });
      await this.events.append(tx, {
        eventType: EventTypes.ADMIN_UPDATED,
        entityType: 'WORKFLOW_TEMPLATE',
        entityId: id,
        oldState: { steps: before.steps.map((s) => s.code) },
        newState: { steps: wf.steps.map((s) => s.code) },
      });
      return wf;
    });
  }

  // --- Génériques ------------------------------------------------------------

  private async createTracked(model: 'client' | 'partner' | 'referrer', entityType: string, data: Record<string, unknown>) {
    return this.prisma.$transaction(async (tx) => {
      const delegate = tx[model] as unknown as { create(args: { data: unknown }): Promise<{ id: string }> };
      const row = await delegate.create({ data });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType, entityId: row.id, newState: data });
      return row;
    });
  }

  private async updateTracked(model: 'client' | 'partner' | 'referrer', entityType: string, id: string, patch: Record<string, unknown>) {
    const delegate = this.prisma[model] as unknown as { findUnique(args: { where: { id: string } }): Promise<Record<string, unknown> | null> };
    const before = await delegate.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Enregistrement introuvable' });
    const diff = diffStates(before, patch);
    return this.prisma.$transaction(async (tx) => {
      const txDelegate = tx[model] as unknown as { update(args: { where: { id: string }; data: unknown }): Promise<unknown> };
      const row = await txDelegate.update({ where: { id }, data: patch });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType, entityId: id, oldState: diff.old, newState: diff.new });
      return row;
    });
  }
}

function assertPositions(steps: { position: number }[]): void {
  const positions = steps.map((s) => s.position).sort((a, b) => a - b);
  if (positions.some((p, i) => p !== i + 1)) {
    throw new BadRequestException({ error: 'INVALID_STEPS', message: 'Les positions des étapes doivent être 1, 2, 3… sans trou' });
  }
}
