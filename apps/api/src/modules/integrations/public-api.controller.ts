import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode, NotFoundException, Param, Post, Query, Req, UnprocessableEntityException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiParam, ApiProduces, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ClientType, DossierStatus, Prisma, Priority } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { RequestContextStore } from '../../common/context/request-context';
import { isoDate, optionalText, requiredText, ZodPipe } from '../../common/validation/zod';
import { appUrl, loadEnv } from '../../config/env';
import { AuthUser } from '../auth/auth.types';
import { Public } from '../auth/decorators';
import { DossiersService } from '../dossiers/dossiers.service';
import { ReferentialsService } from '../referentials/referentials.service';
import { STATES } from '../workflow/dossier-states';
import { AccountingService } from './accounting.service';
import { ApiKeyGuard, ApiRequest, RequireScope } from './api-key.guard';
import { buildIcs, parseCalendarToken } from './integration-rules';

const listSchema = z.object({
  status: z.nativeEnum(DossierStatus).optional(),
  updatedSince: isoDate.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
const requestSchema = z.object({
  externalReference: z.string().trim().max(80).optional(),
  title: requiredText.max(200),
  description: optionalText,
  serviceCode: z.string().trim().min(2).max(20),
  branchCode: z.string().trim().max(10).optional(),
  priority: z.nativeEnum(Priority).default('NORMALE'),
  dueAt: isoDate.optional(),
  client: z.object({
    type: z.nativeEnum(ClientType).default('PERSONNE_PHYSIQUE'),
    name: requiredText.max(160),
    firstName: optionalText,
    phone: z.string().trim().max(30).optional(),
    email: z.string().trim().email().max(160).optional(),
    taxNumber: z.string().trim().max(40).optional(),
    city: z.string().trim().max(80).optional(),
  }),
  land: z
    .object({
      landReference: optionalText,
      region: optionalText,
      department: optionalText,
      district: optionalText,
      locality: optionalText,
      latitude: z.coerce.number().min(-90).max(90).optional(),
      longitude: z.coerce.number().min(-180).max(180).optional(),
      areaSqm: z.coerce.number().min(0).optional(),
    })
    .optional(),
});
const journalSchema = z.object({ from: isoDate, to: isoDate, format: z.enum(['csv', 'json']).default('json') });

const dossierSelect = {
  id: true, reference: true, title: true, status: true, state: true, priority: true, createdAt: true, updatedAt: true, qualifiedAt: true, dueAt: true, closedAt: true, cancelledAt: true,
  landReference: true, locality: true, district: true,
  serviceType: { select: { code: true, name: true } },
  branch: { select: { code: true, name: true } },
  client: { select: { code: true, name: true, firstName: true } },
  origin: { select: { code: true, partnerReference: true, notes: true } },
  steps: { orderBy: { position: 'asc' }, select: { position: true, name: true, status: true, activatedAt: true, dueAt: true, completedAt: true } },
} satisfies Prisma.DossierSelect;
type DossierRow = Prisma.DossierGetPayload<{ select: typeof dossierSelect }>;

/** Vue publique d'un dossier : aucun nom de collaborateur ni donnée financière. */
function present(d: DossierRow, detail = false) {
  const done = d.steps.filter((s) => s.status === 'TERMINEE').length;
  const current = d.steps.find((s) => s.status === 'ACTIVE');
  return {
    reference: d.reference,
    externalReference: d.origin?.partnerReference ?? d.origin?.notes?.match(/^Réf\. externe (.+)$/)?.[1] ?? null,
    title: d.title,
    status: d.status,
    /** État CDC v2.2 (E01 à E25). */
    state: { value: d.state, code: STATES[d.state].code, label: STATES[d.state].label },
    priority: d.priority,
    service: d.serviceType,
    branch: d.branch,
    client: { code: d.client.code, name: `${d.client.name}${d.client.firstName ? ` ${d.client.firstName}` : ''}` },
    progress: { completedSteps: done, totalSteps: d.steps.length, currentStep: current?.name ?? null },
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    qualifiedAt: d.qualifiedAt,
    dueAt: d.dueAt,
    closedAt: d.closedAt,
    cancelledAt: d.cancelledAt,
    ...(detail ? { land: { landReference: d.landReference, locality: d.locality, district: d.district }, steps: d.steps } : {}),
  };
}

/**
 * API d'intégration versionnée (ENF-07) : sites web et partenaires (dépôt de demandes, suivi),
 * logiciels comptables (journal SYSCOHADA), agendas (flux ICS). Authentification par clé d'API.
 */
@ApiTags('API d’intégration v1')
@ApiBearerAuth()
@Public()
@Controller('v1')
export class PublicApiController {
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly dossiers: DossiersService,
    private readonly referentials: ReferentialsService,
    private readonly accounting: AccountingService,
    private readonly tenants: TenantRegistry,
  ) {}

  @Get('ping')
  @UseGuards(ApiKeyGuard)
  @ApiOperation({ summary: 'Vérifier la clé', description: 'Renvoie le cabinet, le nom du client d’intégration et ses portées.' })
  ping(@Req() req: ApiRequest) {
    const c = req.apiClient!;
    return { cabinet: RequestContextStore.get()?.tenant?.slug, client: c.name, scopes: c.scopes, partner: !!c.partnerId };
  }

  @Get('dossiers')
  @UseGuards(ApiKeyGuard)
  @RequireScope('dossiers:read')
  @ApiOperation({ summary: 'Lister les dossiers', description: 'Dossiers du cabinet (ou du seul partenaire lié à la clé), du plus récemment modifié au plus ancien. `updatedSince` permet une synchronisation incrémentale.' })
  @ApiQuery({ name: 'status', required: false, enum: DossierStatus })
  @ApiQuery({ name: 'updatedSince', required: false, description: 'Date ISO 8601' })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 à 100 (50 par défaut)' })
  async list(@Req() req: ApiRequest, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const where: Prisma.DossierWhereInput = { ...this.partnerFilter(req), ...(q.status ? { status: q.status } : {}), ...(q.updatedSince ? { updatedAt: { gte: q.updatedSince } } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.dossier.findMany({ where, select: dossierSelect, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.dossier.count({ where }),
    ]);
    return { items: rows.map((d) => present(d)), total, page: q.page, pageSize: q.pageSize };
  }

  @Get('dossiers/:reference')
  @UseGuards(ApiKeyGuard)
  @RequireScope('dossiers:read')
  @ApiOperation({ summary: 'Suivre un dossier', description: 'Statut, avancement étape par étape et localisation foncière.' })
  @ApiParam({ name: 'reference', example: 'ARC-GEX01-MOR-2026-00125' })
  async get(@Req() req: ApiRequest, @Param('reference') reference: string) {
    const d = await this.prisma.dossier.findFirst({ where: { reference: reference.toUpperCase(), ...this.partnerFilter(req) }, select: dossierSelect });
    if (!d) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Dossier introuvable' });
    return present(d, true);
  }

  @Post('dossier-requests')
  @HttpCode(201)
  @UseGuards(ApiKeyGuard)
  @RequireScope('dossiers:create')
  @ApiOperation({ summary: 'Déposer une demande de dossier', description: 'Crée un dossier « en qualification » confié au destinataire de la clé. Le client est retrouvé par e-mail ou téléphone, sinon créé. En-tête `Idempotency-Key` obligatoire : un nouvel envoi avec la même clé renvoie la même réponse sans doublon.' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Identifiant unique de la demande côté émetteur (8 à 100 caractères)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['title', 'serviceCode', 'client'],
      properties: {
        externalReference: { type: 'string', example: 'WEB-2026-0042' },
        title: { type: 'string', example: 'Morcellement terrain Riviera 3' },
        description: { type: 'string' },
        serviceCode: { type: 'string', example: 'MORCELLEMENT', description: 'Code du type de dossier du cabinet (MORCELLEMENT, FUSION, IMMATRICULATION, COPROPRIETE, CERT_LOCALISATION…)' },
        branchCode: { type: 'string', example: 'SG', description: 'Par défaut : agence de la clé' },
        priority: { type: 'string', enum: Object.values(Priority) },
        dueAt: { type: 'string', format: 'date-time' },
        client: { type: 'object', required: ['name'], properties: { type: { type: 'string', enum: Object.values(ClientType) }, name: { type: 'string', example: 'Koné' }, firstName: { type: 'string', example: 'Awa' }, phone: { type: 'string', example: '+225 07 00 00 00 00' }, email: { type: 'string' }, taxNumber: { type: 'string' }, city: { type: 'string' } } },
        land: { type: 'object', properties: { landReference: { type: 'string', example: 'TF 12345 de Bingerville' }, region: { type: 'string' }, department: { type: 'string' }, district: { type: 'string' }, locality: { type: 'string' }, latitude: { type: 'number' }, longitude: { type: 'number' }, areaSqm: { type: 'number' } } },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Dossier créé ; `warnings` signale un doublon probable (le cabinet le vérifiera).' })
  async createRequest(@Req() req: ApiRequest, @Body(new ZodPipe(requestSchema)) body: z.infer<typeof requestSchema>) {
    if (!req.header('idempotency-key')) throw new BadRequestException({ error: 'IDEMPOTENCY_KEY_REQUIRED', message: 'En-tête Idempotency-Key obligatoire' });
    const client = req.apiClient!;
    const user = req.user as AuthUser;
    const [service, branch, owner] = await Promise.all([
      this.prisma.serviceType.findFirst({ where: { code: body.serviceCode.toUpperCase(), active: true }, select: { id: true } }),
      body.branchCode ? this.prisma.branch.findUnique({ where: { code: body.branchCode.toUpperCase() }, select: { id: true } }) : this.prisma.branch.findUnique({ where: { id: client.defaultBranchId }, select: { id: true } }),
      this.prisma.user.findFirst({ where: { id: client.defaultOwnerId, deactivatedAt: null }, select: { id: true, orgUnitId: true } }),
    ]);
    if (!service) throw new UnprocessableEntityException({ error: 'UNKNOWN_SERVICE', message: `Prestation inconnue : ${body.serviceCode}` });
    if (!branch) throw new UnprocessableEntityException({ error: 'UNKNOWN_BRANCH', message: `Agence inconnue : ${body.branchCode}` });
    if (!owner?.orgUnitId) throw new ConflictException({ error: 'OWNER_UNAVAILABLE', message: 'Le destinataire des demandes de cette clé n’est plus actif : contactez le cabinet' });

    const clientId = await this.findOrCreateClient(body.client);
    const origin = client.partnerId
      ? { code: 'PARTENAIRE' as const, partnerId: client.partnerId, partnerReference: body.externalReference ?? null }
      : { code: 'CLIENT' as const, channel: `API — ${client.name}`.slice(0, 80), notes: body.externalReference ? `Réf. externe ${body.externalReference}` : null };
    const input = {
      title: body.title,
      description: body.description ?? null,
      clientId,
      serviceTypeId: service.id,
      branchId: branch.id,
      orgUnitId: owner.orgUnitId,
      ownerId: owner.id,
      priority: body.priority,
      urgent: false,
      origin,
      dueAt: body.dueAt ?? null,
      ...(body.land ?? {}),
      ignoreDuplicates: false,
    };
    const warnings: string[] = [];
    let created: { id: string; reference: string; status: string; createdAt: Date };
    try {
      created = await this.dossiers.create(user, input as never);
    } catch (err) {
      const code = (err as { response?: { error?: string } }).response?.error;
      if (code !== 'POSSIBLE_DUPLICATE') throw err;
      // Doublon probable : la demande est tout de même enregistrée ; le cabinet tranchera (signalé par l'IA).
      warnings.push('POSSIBLE_DUPLICATE');
      created = await this.dossiers.create(user, { ...input, ignoreDuplicates: true } as never);
    }
    return { reference: created.reference, status: created.status, createdAt: created.createdAt, warnings };
  }

  @Get('accounting/journal')
  @UseGuards(ApiKeyGuard)
  @RequireScope('accounting:read')
  @ApiOperation({ summary: 'Journal comptable SYSCOHADA', description: 'Écritures des journaux de ventes et de trésorerie de la période (factures émises, annulations, règlements). Comptes paramétrables par le cabinet.' })
  @ApiQuery({ name: 'from', required: true, example: '2026-09-01' })
  @ApiQuery({ name: 'to', required: true, example: '2026-09-30' })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv'] })
  @ApiProduces('application/json', 'text/csv')
  async journal(@Query(new ZodPipe(journalSchema)) q: z.infer<typeof journalSchema>, @Req() req: ApiRequest) {
    const to = endOfDay(q.to);
    if (q.from > to) throw new BadRequestException({ error: 'PERIOD_INVERTED', message: 'La date de début doit précéder la date de fin' });
    if (q.format === 'csv') {
      req.res?.setHeader('content-type', 'text/csv; charset=utf-8');
      req.res?.setHeader('content-disposition', 'attachment; filename="journal-archiva.csv"');
      return this.accounting.journalCsv(q.from, to, 'API');
    }
    return { from: q.from, to, lines: await this.accounting.journal(q.from, to, 'API') };
  }

  /** Flux d'agenda personnel (lien secret, sans clé d'API) : échéances des tâches et dossiers. */
  @Get('calendar/:token.ics')
  @Header('content-type', 'text/calendar; charset=utf-8')
  @Header('cache-control', 'private, max-age=300')
  @ApiOperation({ summary: 'Agenda des échéances (ICS)', description: 'Lien personnel généré dans « Mon compte » ; à ajouter dans Google Agenda, Outlook ou le calendrier du téléphone.' })
  async calendar(@Param('token') token: string) {
    const parsed = parseCalendarToken(token);
    if (!parsed) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Agenda introuvable' });
    const { tenant } = await this.tenants.resolve(parsed.tenant, { allowExpired: true });
    RequestContextStore.assign({ tenant });
    const user = await this.prisma.user.findFirst({ where: { calendarTokenHash: parsed.hash, deactivatedAt: null }, select: { id: true, firstName: true, lastName: true } });
    if (!user) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Agenda introuvable' });
    const [tasks, owned] = await Promise.all([
      this.prisma.assignment.findMany({ where: { userId: user.id, active: true, status: { notIn: ['VALIDE', 'TERMINE', 'ANNULE'] }, dueAt: { not: null } }, select: { id: true, dueAt: true, role: true, step: { select: { name: true } }, dossier: { select: { id: true, reference: true, title: true, locality: true } } }, take: 300 }),
      this.prisma.dossier.findMany({ where: { ownerId: user.id, status: { in: ['EN_QUALIFICATION', 'EN_COURS'] }, dueAt: { not: null } }, select: { id: true, reference: true, title: true, dueAt: true }, take: 300 }),
    ]);
    const link = (id: string) => appUrl(this.env, `/dossiers/${id}`, tenant.slug);
    return buildIcs(`ARCHIVA — ${user.firstName} ${user.lastName}`, [
      ...tasks.map((t) => ({ uid: `task-${t.id}`, title: `${t.dossier.reference} — ${t.step.name}`, description: `${t.dossier.title}${t.dossier.locality ? `\nLieu : ${t.dossier.locality}` : ''}\nRôle : ${t.role.toLowerCase()}`, due: t.dueAt!, url: link(t.dossier.id) })),
      ...owned.map((d) => ({ uid: `dossier-${d.id}`, title: `Échéance dossier ${d.reference}`, description: d.title, due: d.dueAt!, url: link(d.id) })),
    ]);
  }

  private partnerFilter(req: ApiRequest): Prisma.DossierWhereInput {
    const partnerId = req.apiClient?.partnerId;
    return partnerId ? { origin: { partnerId } } : {};
  }

  private async findOrCreateClient(c: z.infer<typeof requestSchema>['client']): Promise<string> {
    const phoneDigits = c.phone?.replace(/\D/g, '').replace(/^225/, '');
    const or: Prisma.ClientWhereInput[] = [];
    if (c.email) or.push({ email: { equals: c.email, mode: 'insensitive' } });
    if (phoneDigits && phoneDigits.length >= 8) or.push({ phone: { contains: phoneDigits.slice(-8) } });
    const existing = or.length ? await this.prisma.client.findFirst({ where: { deactivatedAt: null, OR: or }, select: { id: true, name: true } }) : null;
    if (existing && existing.name.toLowerCase() === c.name.toLowerCase()) return existing.id;
    const created = await this.referentials.createClient({ type: c.type, name: c.name, firstName: c.firstName ?? null, phone: c.phone ?? null, email: c.email ?? null, taxNumber: c.taxNumber ?? null, city: c.city ?? null });
    return (created as { id: string }).id;
  }
}

const endOfDay = (d: Date) => (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 ? new Date(d.getTime() + 86_399_999) : d);
