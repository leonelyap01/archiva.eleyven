import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Attendance, BoundaryStatus, ConvocationChannel, MailChannel, Prisma } from '@prisma/client';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { AuthUser } from '../auth/auth.types';
import { assertVersionsInDossier } from '../coordination/coordination.shared';
import { ChannelsService } from '../mobile/channels.service';
import { mailNumber } from '../registry/registry-rules';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { DossierStateService } from '../workflow/dossier-state.service';
import {
  attends,
  BOUNDARY_STATUS_LABELS,
  boundaryNumber,
  boundaryOutcome,
  maskPhone,
  MAX_OTP_ATTEMPTS,
  minutesHash,
  newOtp,
  noticeRespected,
  otpHash,
} from './boundary-rules';

export interface CreateBoundaryInput {
  landObjectId?: string | null;
  scheduledAt?: Date | null;
  place?: string | null;
  noticeDays?: number | null;
  surveyorId?: string | null;
  dossierPartyIds?: string[];
  inviteAllParties?: boolean;
}

export interface UpdateBoundaryInput {
  landObjectId?: string | null;
  scheduledAt?: Date | null;
  place?: string | null;
  noticeDays?: number | null;
  surveyorId?: string | null;
}

export interface ConvokeInviteeInput {
  channel: ConvocationChannel;
  convokedAt?: Date | null;
  proof?: string | null;
  registerMail?: boolean;
}

export interface HoldSessionInput {
  heldAt?: Date | null;
  sessionNotes?: string | null;
  attendance: { inviteeId: string; attendance: Attendance; representativeName?: string | null; identityChecked?: boolean }[];
  markers?: { label: string; kind?: string; lat?: number | null; lng?: number | null; notes?: string | null }[];
}

export interface SignInviteeInput {
  decision: 'SIGNE' | 'REFUS' | 'CONTESTE';
  method?: 'OTP' | 'TABLETTE' | 'PAPIER' | null;
  otpCode?: string | null;
  signatureImage?: string | null;
  reason?: string | null;
}

const include = {
  landObject: { select: { id: true, reference: true, archivaId: true, locality: true, district: true, department: true } },
  surveyor: { select: userPublicSelect },
  createdBy: { select: userPublicSelect },
  previous: { select: { id: true, number: true, round: true, status: true } },
  next: { select: { id: true, number: true, round: true, status: true } },
  invitees: {
    orderBy: { createdAt: 'asc' },
    include: {
      dossierParty: {
        select: {
          id: true,
          role: true,
          share: true,
          party: { select: { id: true, code: true, type: true, name: true, firstName: true, phone: true, email: true, idType: true, idNumber: true } },
        },
      },
      mailItem: { select: { id: true, number: true, status: true, date: true } },
    },
  },
  markers: { orderBy: { label: 'asc' } },
  attachments: {
    orderBy: { createdAt: 'asc' },
    include: {
      documentVersion: { select: { id: true, version: true, fileName: true, sha256: true, document: { select: { id: true, title: true } } } },
      addedBy: { select: userPublicSelect },
    },
  },
} satisfies Prisma.BoundarySurveyInclude;

type Row = Prisma.BoundarySurveyGetPayload<{ include: typeof include }>;

const PARTY_NAME = (p: { name: string; firstName: string | null }) => (p.firstName ? `${p.firstName} ${p.name}` : p.name);

function toMailChannel(c: ConvocationChannel): MailChannel {
  switch (c) {
    case 'RECOMMANDE':
      return 'RECOMMANDE';
    case 'MAIN_PROPRE':
      return 'MAIN_PROPRE';
    case 'EMAIL':
      return 'EMAIL';
    default:
      return 'POSTE';
  }
}

/**
 * Bornage contradictoire (CDC ARCHIVA v2.2 §30.4, EF-FO-11 à 13) :
 * préparation, convocations (avec contrôle du délai de prévenance et inscription au courrier),
 * tenue de la séance (présences, bornes, photos), rédaction et signature du PV (géomètre + parties,
 * refus, contestation ouvrant le litige E22, PV de carence et nouvelle convocation).
 */
@Injectable()
export class BoundaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
    private readonly states: DossierStateService,
    private readonly channels: ChannelsService,
  ) {}

  async list(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const rows = await this.prisma.boundarySurvey.findMany({ where: { dossierId }, include, orderBy: [{ round: 'desc' }, { createdAt: 'desc' }] });
    return rows.map((r) => this.serialize(r));
  }

  async get(user: AuthUser, id: string) {
    const row = await this.load(user, id);
    return this.serialize(row);
  }

  async create(user: AuthUser, dossierId: string, input: CreateBoundaryInput) {
    await this.scope.assertDossierAccess(user, dossierId);
    if (input.landObjectId) await this.assertLinkedParcel(dossierId, input.landObjectId);
    if (input.surveyorId) await this.assertActiveUser(input.surveyorId);
    const defaultNotice = (await this.settings.getNumber('boundary.notice_days')) || 8;
    const noticeDays = input.noticeDays ?? defaultNotice;

    // Parties à convoquer : explicites, ou toutes les parties actives du dossier par défaut.
    let partyIds = input.dossierPartyIds;
    if (!partyIds && input.inviteAllParties !== false) {
      const active = await this.prisma.dossierParty.findMany({ where: { dossierId, removedAt: null }, select: { id: true } });
      partyIds = active.map((p) => p.id);
    } else if (partyIds?.length) {
      const unique = [...new Set(partyIds)];
      const found = await this.prisma.dossierParty.count({ where: { id: { in: unique }, dossierId, removedAt: null } });
      if (found !== unique.length) throw new BadRequestException({ error: 'PARTY_NOT_IN_DOSSIER', message: 'Une des parties sélectionnées n’appartient pas à ce dossier' });
      partyIds = unique;
    }

    const id = await this.prisma.$transaction(async (tx) => {
      const number = await this.nextNumber(tx);
      const survey = await tx.boundarySurvey.create({
        data: {
          number,
          dossierId,
          landObjectId: input.landObjectId ?? null,
          round: 1,
          scheduledAt: input.scheduledAt ?? null,
          place: input.place?.trim() || null,
          noticeDays,
          surveyorId: input.surveyorId ?? null,
          createdById: user.id,
          invitees: partyIds?.length ? { create: partyIds.map((dossierPartyId) => ({ dossierPartyId })) } : undefined,
        },
      });
      await this.events.append(tx, {
        eventType: EventTypes.BOUNDARY_CREATED,
        entityType: 'BOUNDARY_SURVEY',
        entityId: survey.id,
        dossierId,
        newState: { number, round: 1, scheduledAt: survey.scheduledAt, place: survey.place, noticeDays, invitees: partyIds?.length ?? 0 },
      });
      return survey.id;
    });
    return this.get(user, id);
  }

  async update(user: AuthUser, id: string, input: UpdateBoundaryInput) {
    const s = await this.load(user, id);
    if (!['PREPARATION', 'CONVOQUE'].includes(s.status)) {
      throw new ConflictException({ error: 'BOUNDARY_FROZEN', message: 'Les caractéristiques de la séance ne peuvent plus être modifiées après sa tenue' });
    }
    if (input.landObjectId) await this.assertLinkedParcel(s.dossierId, input.landObjectId);
    if (input.surveyorId) await this.assertActiveUser(input.surveyorId);
    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.BoundarySurveyUncheckedUpdateInput = {};
      if (input.landObjectId !== undefined) data.landObjectId = input.landObjectId;
      if (input.scheduledAt !== undefined) data.scheduledAt = input.scheduledAt;
      if (input.place !== undefined) data.place = input.place?.trim() || null;
      if (input.noticeDays !== undefined && input.noticeDays !== null) data.noticeDays = input.noticeDays;
      if (input.surveyorId !== undefined) data.surveyorId = input.surveyorId;
      await tx.boundarySurvey.update({ where: { id }, data });
      await this.events.append(tx, { eventType: EventTypes.BOUNDARY_UPDATED, entityType: 'BOUNDARY_SURVEY', entityId: id, dossierId: s.dossierId, newState: data });
    });
    return this.get(user, id);
  }

  async addInvitee(user: AuthUser, id: string, dossierPartyId: string) {
    const s = await this.load(user, id);
    if (!['PREPARATION', 'CONVOQUE'].includes(s.status)) {
      throw new ConflictException({ error: 'BOUNDARY_FROZEN', message: 'Impossible d’ajouter une partie après la tenue de la séance' });
    }
    const dp = await this.prisma.dossierParty.findFirst({ where: { id: dossierPartyId, dossierId: s.dossierId, removedAt: null }, include: { party: { select: { name: true, firstName: true } } } });
    if (!dp) throw new BadRequestException({ error: 'PARTY_NOT_IN_DOSSIER', message: 'Partie introuvable dans ce dossier' });
    if (s.invitees.some((i) => i.dossierPartyId === dossierPartyId)) {
      throw new ConflictException({ error: 'INVITEE_EXISTS', message: 'Cette partie est déjà convoquée à cette séance' });
    }
    await this.prisma.$transaction(async (tx) => {
      const inv = await tx.boundaryInvitee.create({ data: { surveyId: id, dossierPartyId } });
      await this.events.append(tx, { eventType: EventTypes.BOUNDARY_INVITEE_ADDED, entityType: 'BOUNDARY_SURVEY', entityId: id, dossierId: s.dossierId, newState: { inviteeId: inv.id, party: PARTY_NAME(dp.party), role: dp.role } });
    });
    return this.get(user, id);
  }

  async removeInvitee(user: AuthUser, id: string, inviteeId: string) {
    const s = await this.load(user, id);
    if (s.status !== 'PREPARATION') throw new ConflictException({ error: 'BOUNDARY_FROZEN', message: 'Une partie convoquée ne peut plus être retirée' });
    const inv = s.invitees.find((i) => i.id === inviteeId);
    if (!inv) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Invité introuvable' });
    await this.prisma.$transaction(async (tx) => {
      await tx.boundaryInvitee.delete({ where: { id: inviteeId } });
      await this.events.append(tx, { eventType: EventTypes.BOUNDARY_INVITEE_REMOVED, entityType: 'BOUNDARY_SURVEY', entityId: id, dossierId: s.dossierId, oldState: { inviteeId, party: PARTY_NAME(inv.dossierParty.party) } });
    });
    return this.get(user, id);
  }

  /** Enregistre la convocation d'une partie (canal, date, preuve, et inscription optionnelle au courrier départ). */
  async convokeInvitee(user: AuthUser, id: string, inviteeId: string, input: ConvokeInviteeInput) {
    const s = await this.load(user, id);
    if (!['PREPARATION', 'CONVOQUE'].includes(s.status)) {
      throw new ConflictException({ error: 'BOUNDARY_FROZEN', message: 'Les convocations sont closes une fois la séance tenue' });
    }
    const inv = s.invitees.find((i) => i.id === inviteeId);
    if (!inv) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Invité introuvable' });
    const convokedAt = input.convokedAt ?? new Date();
    const partyName = PARTY_NAME(inv.dossierParty.party);

    await this.prisma.$transaction(async (tx) => {
      let mailItemId = inv.mailItemId;
      if (input.registerMail && !mailItemId && input.channel !== 'SMS') {
        const year = convokedAt.getUTCFullYear();
        const [seq] = await tx.$queryRaw<{ lastValue: number }[]>`
          INSERT INTO reference_sequences ("key", "lastValue") VALUES (${`MAIL_DEPART:${year}`}, 1)
          ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
          RETURNING "lastValue"`;
        const number = mailNumber('DEPART', year, seq.lastValue);
        const dateLabel = s.scheduledAt ? s.scheduledAt.toLocaleDateString('fr-FR') : 'date à préciser';
        const mail = await tx.mailItem.create({
          data: {
            number,
            direction: 'DEPART',
            date: convokedAt,
            correspondent: partyName,
            subject: `Convocation au bornage contradictoire ${s.number} (${dateLabel})`,
            channel: toMailChannel(input.channel),
            dossierId: s.dossierId,
            status: 'ENVOYE',
            proofRef: input.proof?.trim() || null,
            proofAt: input.proof?.trim() ? convokedAt : null,
            createdById: user.id,
          },
        });
        mailItemId = mail.id;
        await this.events.append(tx, { eventType: EventTypes.MAIL_REGISTERED, entityType: 'MAIL', entityId: mail.id, dossierId: s.dossierId, newState: { number, direction: 'DEPART', correspondent: partyName, subject: mail.subject, status: 'ENVOYE' } });
      }
      await tx.boundaryInvitee.update({
        where: { id: inviteeId },
        data: { convocationChannel: input.channel, convokedAt, convocationProof: input.proof?.trim() || null, mailItemId },
      });
      await this.events.append(tx, {
        eventType: EventTypes.BOUNDARY_CONVOCATION_SENT,
        entityType: 'BOUNDARY_SURVEY',
        entityId: id,
        dossierId: s.dossierId,
        newState: { inviteeId, party: partyName, channel: input.channel, convokedAt, proof: input.proof?.trim() || null, mailItemId },
      });
    });
    return this.get(user, id);
  }

  /** Valide l'étape des convocations (PREPARATION → CONVOQUE) en contrôlant le délai de prévenance (EF-FO-11). */
  async markConvoked(user: AuthUser, id: string, input: { scheduledAt?: Date | null; place?: string | null; channel?: ConvocationChannel; convokedAt?: Date | null; proof?: string | null; forceNotice?: boolean }) {
    const s = await this.load(user, id);
    if (s.status !== 'PREPARATION') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Cette séance est déjà convoquée ou avancée' });
    const scheduledAt = input.scheduledAt ?? s.scheduledAt;
    if (!scheduledAt) throw new BadRequestException({ error: 'SCHEDULE_REQUIRED', message: 'Indiquer la date et l’heure de la séance avant de convoquer' });
    if (!s.invitees.length) throw new ConflictException({ error: 'NO_INVITEES', message: 'Ajouter au moins une partie à convoquer (propriétaire ou riverain)' });

    const batchAt = input.convokedAt ?? new Date();
    const unconvoked = s.invitees.filter((i) => !i.convokedAt);
    if (unconvoked.length && !input.channel) {
      throw new ConflictException({
        error: 'INVITEES_NOT_CONVOKED',
        message: 'Toutes les parties doivent être convoquées avant de valider l’étape',
        missing: unconvoked.map((i) => PARTY_NAME(i.dossierParty.party)),
      });
    }

    const latestConvoked = new Date(
      Math.max(...s.invitees.map((i) => (i.convokedAt ?? batchAt).getTime())),
    );
    if (!noticeRespected(latestConvoked, scheduledAt, s.noticeDays) && !input.forceNotice) {
      throw new ConflictException({
        error: 'NOTICE_PERIOD_NOT_RESPECTED',
        message: `Le délai de prévenance minimal de ${s.noticeDays} jours n’est pas respecté entre la dernière convocation et la séance`,
        noticeDays: s.noticeDays,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      if (unconvoked.length && input.channel) {
        for (const inv of unconvoked) {
          await tx.boundaryInvitee.update({
            where: { id: inv.id },
            data: { convocationChannel: input.channel, convokedAt: batchAt, convocationProof: input.proof?.trim() || null },
          });
          await this.events.append(tx, {
            eventType: EventTypes.BOUNDARY_CONVOCATION_SENT,
            entityType: 'BOUNDARY_SURVEY',
            entityId: id,
            dossierId: s.dossierId,
            newState: { inviteeId: inv.id, party: PARTY_NAME(inv.dossierParty.party), channel: input.channel, convokedAt: batchAt },
          });
        }
      }
      await tx.boundarySurvey.update({
        where: { id },
        data: { status: 'CONVOQUE', scheduledAt, place: input.place !== undefined ? input.place?.trim() || null : s.place, convokedAt: latestConvoked },
      });
      await this.events.append(tx, {
        eventType: EventTypes.BOUNDARY_CONVOKED,
        entityType: 'BOUNDARY_SURVEY',
        entityId: id,
        dossierId: s.dossierId,
        oldState: { status: s.status },
        newState: { status: 'CONVOQUE', scheduledAt, convokedAt: latestConvoked, noticeRespected: noticeRespected(latestConvoked, scheduledAt, s.noticeDays) },
      });
    });
    return this.get(user, id);
  }

  /** Tenue de la séance sur le terrain (CONVOQUE → SEANCE_TENUE) : présences, identités vérifiées, bornes relevées. */
  async holdSession(user: AuthUser, id: string, input: HoldSessionInput) {
    const s = await this.load(user, id);
    if (!['CONVOQUE', 'SEANCE_TENUE'].includes(s.status)) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: 'La séance doit être convoquée pour enregistrer sa tenue' });
    }
    const byId = new Map(s.invitees.map((i) => [i.id, i]));
    for (const a of input.attendance) {
      if (!byId.has(a.inviteeId)) throw new BadRequestException({ error: 'UNKNOWN_INVITEE', message: 'Un des invités indiqués n’appartient pas à cette séance' });
      if (a.attendance === 'REPRESENTE' && !a.representativeName?.trim()) {
        throw new BadRequestException({ error: 'REPRESENTATIVE_REQUIRED', message: 'Indiquer le nom du représentant pour une partie représentée' });
      }
    }
    const covered = new Set(input.attendance.map((a) => a.inviteeId));
    const missing = s.invitees.filter((i) => !covered.has(i.id) && !i.attendance);
    if (missing.length) {
      throw new ConflictException({
        error: 'ATTENDANCE_INCOMPLETE',
        message: 'Renseigner la présence (présent, représenté ou absent) pour toutes les parties convoquées',
        missing: missing.map((i) => PARTY_NAME(i.dossierParty.party)),
      });
    }

    const heldAt = input.heldAt ?? s.heldAt ?? new Date();
    await this.prisma.$transaction(async (tx) => {
      for (const a of input.attendance) {
        await tx.boundaryInvitee.update({
          where: { id: a.inviteeId },
          data: {
            attendance: a.attendance,
            representativeName: a.attendance === 'REPRESENTE' ? a.representativeName?.trim() || null : null,
            identityChecked: a.attendance === 'ABSENT' ? false : !!a.identityChecked,
          },
        });
      }
      if (input.markers?.length) {
        for (const m of input.markers) {
          await tx.boundaryMarker.create({
            data: { surveyId: id, label: m.label.trim(), kind: m.kind ?? 'POSEE', lat: m.lat ?? null, lng: m.lng ?? null, notes: m.notes?.trim() || null },
          });
        }
      }
      await tx.boundarySurvey.update({
        where: { id },
        data: { status: 'SEANCE_TENUE', heldAt, ...(input.sessionNotes !== undefined ? { sessionNotes: input.sessionNotes?.trim() || null } : {}) },
      });
      await this.events.append(tx, {
        eventType: EventTypes.BOUNDARY_SESSION_HELD,
        entityType: 'BOUNDARY_SURVEY',
        entityId: id,
        dossierId: s.dossierId,
        oldState: { status: s.status },
        newState: {
          status: 'SEANCE_TENUE',
          heldAt,
          present: input.attendance.filter((a) => attends(a.attendance)).length,
          absent: input.attendance.filter((a) => !attends(a.attendance)).length,
          markersAdded: input.markers?.length ?? 0,
        },
      });
    });
    return this.get(user, id);
  }

  async addMarker(user: AuthUser, id: string, input: { label: string; kind?: string; lat?: number | null; lng?: number | null; notes?: string | null }) {
    const s = await this.load(user, id);
    if (!['PREPARATION', 'CONVOQUE', 'SEANCE_TENUE'].includes(s.status)) {
      throw new ConflictException({ error: 'BOUNDARY_FROZEN', message: 'Les bornes ne peuvent plus être modifiées une fois le PV mis en signature' });
    }
    await this.prisma.boundaryMarker.create({
      data: { surveyId: id, label: input.label.trim(), kind: input.kind ?? 'POSEE', lat: input.lat ?? null, lng: input.lng ?? null, notes: input.notes?.trim() || null },
    });
    return this.get(user, id);
  }

  async removeMarker(user: AuthUser, id: string, markerId: string) {
    const s = await this.load(user, id);
    if (!['PREPARATION', 'CONVOQUE', 'SEANCE_TENUE'].includes(s.status)) {
      throw new ConflictException({ error: 'BOUNDARY_FROZEN', message: 'Les bornes ne peuvent plus être modifiées une fois le PV mis en signature' });
    }
    const m = s.markers.find((x) => x.id === markerId);
    if (!m) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Borne introuvable' });
    await this.prisma.boundaryMarker.delete({ where: { id: markerId } });
    return this.get(user, id);
  }

  async addAttachment(user: AuthUser, id: string, input: { documentVersionId: string; kind: string }) {
    const s = await this.load(user, id);
    if (s.status === 'CLOS' || s.status === 'ANNULE') {
      throw new ConflictException({ error: 'BOUNDARY_CLOSED', message: 'Impossible de rattacher une pièce à une séance close ou annulée' });
    }
    await assertVersionsInDossier(this.prisma, s.dossierId, [input.documentVersionId]);
    if (s.attachments.some((a) => a.documentVersionId === input.documentVersionId)) {
      throw new ConflictException({ error: 'ATTACHMENT_EXISTS', message: 'Cette version est déjà rattachée à la séance' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.boundaryAttachment.create({ data: { surveyId: id, documentVersionId: input.documentVersionId, kind: input.kind, addedById: user.id } });
      await this.events.append(tx, { eventType: EventTypes.BOUNDARY_ATTACHED, entityType: 'BOUNDARY_SURVEY', entityId: id, dossierId: s.dossierId, newState: { documentVersionId: input.documentVersionId, kind: input.kind } });
    });
    return this.get(user, id);
  }

  /** Rédaction du procès-verbal : calcule son empreinte SHA-256 et ouvre la phase de signature (PV_EN_SIGNATURE). */
  async saveMinutes(user: AuthUser, id: string, input: { minutes: string; openForSignature?: boolean }) {
    const s = await this.load(user, id);
    if (!['SEANCE_TENUE', 'PV_EN_SIGNATURE'].includes(s.status)) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: 'La séance doit être tenue avant de rédiger le procès-verbal' });
    }
    if (s.surveyorSignedAt || s.invitees.some((i) => i.signature !== 'EN_ATTENTE')) {
      throw new ConflictException({ error: 'MINUTES_FROZEN', message: 'Le texte du PV est figé dès qu’une signature a été recueillie' });
    }
    const text = input.minutes.trim();
    if (text.length < 10) throw new BadRequestException({ error: 'MINUTES_TOO_SHORT', message: 'Le texte du procès-verbal est trop court' });
    const sha = minutesHash(text);
    const nextStatus: BoundaryStatus = input.openForSignature === false ? s.status : 'PV_EN_SIGNATURE';
    await this.prisma.$transaction(async (tx) => {
      await tx.boundarySurvey.update({ where: { id }, data: { minutes: text, minutesAt: new Date(), minutesSha256: sha, status: nextStatus } });
      await this.events.append(tx, { eventType: EventTypes.BOUNDARY_MINUTES_WRITTEN, entityType: 'BOUNDARY_SURVEY', entityId: id, dossierId: s.dossierId, newState: { status: nextStatus, minutesSha256: sha, length: text.length } });
    });
    return this.get(user, id);
  }

  /** Signature du PV par le géomètre-expert habilité (permission `boundary.sign`) : fige définitivement le texte du PV. */
  async signSurveyor(user: AuthUser, id: string) {
    const s = await this.load(user, id);
    if (!['SEANCE_TENUE', 'PV_EN_SIGNATURE'].includes(s.status)) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: 'Le PV ne peut être signé qu’après la tenue de la séance' });
    }
    if (!s.minutes?.trim()) throw new ConflictException({ error: 'MINUTES_REQUIRED', message: 'Rédiger le texte du procès-verbal avant de le signer' });
    if (s.surveyorSignedAt) throw new ConflictException({ error: 'ALREADY_SIGNED', message: 'Le géomètre-expert a déjà signé ce procès-verbal' });
    const sha = s.minutesSha256 ?? minutesHash(s.minutes);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.boundarySurvey.update({ where: { id }, data: { surveyorId: user.id, surveyorSignedAt: now, minutesSha256: sha, status: 'PV_EN_SIGNATURE' } });
      await this.events.append(tx, {
        eventType: EventTypes.BOUNDARY_SURVEYOR_SIGNED,
        entityType: 'BOUNDARY_SURVEY',
        entityId: id,
        dossierId: s.dossierId,
        newState: { surveyorId: user.id, signedAt: now, minutesSha256: sha },
      });
    });
    return this.get(user, id);
  }

  /** Envoi d'un code OTP par SMS à une partie présente pour signature électronique du PV (EF-FO-12). */
  async sendInviteeOtp(user: AuthUser, id: string, inviteeId: string) {
    const s = await this.load(user, id);
    if (s.status !== 'PV_EN_SIGNATURE' || !s.minutesSha256) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: 'Le procès-verbal doit être en signature pour envoyer un code OTP' });
    }
    const inv = s.invitees.find((i) => i.id === inviteeId);
    if (!inv) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Invité introuvable' });
    if (!attends(inv.attendance)) throw new ConflictException({ error: 'INVITEE_ABSENT', message: 'Une partie absente ne peut pas signer le PV' });
    if (inv.signature !== 'EN_ATTENTE') throw new ConflictException({ error: 'ALREADY_DECIDED', message: 'La position de cette partie est déjà enregistrée' });
    const phone = inv.dossierParty.party.phone;
    if (!phone) throw new BadRequestException({ error: 'PHONE_MISSING', message: 'Aucun numéro de téléphone enregistré pour cette partie' });

    const otpMinutes = (await this.settings.getNumber('boundary.otp_minutes')) || 15;
    const code = newOtp();
    const expiresAt = new Date(Date.now() + otpMinutes * 60_000);
    const sms = await this.channels.sendSms(phone, `ARCHIVA : code ${code} pour signer le PV de bornage ${s.number} (valable ${otpMinutes} min).`);
    if (!sms.ok) {
      if (sms.error === 'SMS_NOT_CONFIGURED') {
        throw new ServiceUnavailableException({ error: 'SMS_NOT_CONFIGURED', message: 'La passerelle SMS n’est pas configurée : utilisez la signature sur tablette ou sur papier scanné' });
      }
      if (sms.error === 'INVALID_PHONE') {
        throw new BadRequestException({ error: 'INVALID_PHONE', message: 'Numéro de téléphone invalide pour l’envoi de SMS' });
      }
      throw new ServiceUnavailableException({ error: 'SMS_FAILED', message: `Échec de l’envoi du SMS : ${sms.error}` });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.boundaryInvitee.update({ where: { id: inviteeId }, data: { otpHash: otpHash(inviteeId, code), otpExpiresAt: expiresAt, otpAttempts: 0 } });
      await this.events.append(tx, {
        eventType: EventTypes.BOUNDARY_OTP_SENT,
        entityType: 'BOUNDARY_SURVEY',
        entityId: id,
        dossierId: s.dossierId,
        newState: { inviteeId, party: PARTY_NAME(inv.dossierParty.party), phone: maskPhone(phone), expiresAt },
      });
    });
    return { sentTo: maskPhone(phone), expiresAt };
  }

  /** Enregistre la signature, le refus de signer ou la contestation d'une partie présente (EF-FO-12 / EF-FO-13). */
  async recordInviteeDecision(user: AuthUser, id: string, inviteeId: string, input: SignInviteeInput) {
    const s = await this.load(user, id);
    if (s.status !== 'PV_EN_SIGNATURE' || !s.minutesSha256) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: 'Le procès-verbal doit être rédigé et ouvert à la signature' });
    }
    const inv = s.invitees.find((i) => i.id === inviteeId);
    if (!inv) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Invité introuvable' });
    if (!attends(inv.attendance)) throw new ConflictException({ error: 'INVITEE_ABSENT', message: 'Seule une partie présente ou représentée peut signer ou contester le PV' });
    if (inv.signature !== 'EN_ATTENTE') throw new ConflictException({ error: 'ALREADY_DECIDED', message: 'La décision de cette partie a déjà été enregistrée' });

    const partyName = PARTY_NAME(inv.dossierParty.party);
    if (input.decision === 'SIGNE') {
      const method = input.method ?? 'TABLETTE';
      if (method === 'OTP') {
        if (!inv.otpHash || !inv.otpExpiresAt) throw new ConflictException({ error: 'OTP_NOT_SENT', message: 'Aucun code OTP actif pour cette partie' });
        if (inv.otpExpiresAt.getTime() < Date.now()) throw new ConflictException({ error: 'OTP_EXPIRED', message: 'Le code OTP a expiré ; renvoyer un nouveau code' });
        if (inv.otpAttempts >= MAX_OTP_ATTEMPTS) throw new ConflictException({ error: 'OTP_LOCKED', message: 'Trop de tentatives erronées ; renvoyer un nouveau code OTP' });
        if (!input.otpCode || otpHash(inviteeId, input.otpCode) !== inv.otpHash) {
          await this.prisma.boundaryInvitee.update({ where: { id: inviteeId }, data: { otpAttempts: { increment: 1 } } });
          throw new BadRequestException({ error: 'INVALID_OTP', message: 'Code OTP incorrect' });
        }
      }
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.boundaryInvitee.update({
          where: { id: inviteeId },
          data: {
            signature: 'SIGNE',
            signMethod: method,
            signedAt: now,
            signatureImage: input.signatureImage ?? null,
            signedMinutesSha256: s.minutesSha256,
            otpHash: null,
            otpExpiresAt: null,
          },
        });
        await this.events.append(tx, {
          eventType: EventTypes.BOUNDARY_PARTY_SIGNED,
          entityType: 'BOUNDARY_SURVEY',
          entityId: id,
          dossierId: s.dossierId,
          newState: { inviteeId, party: partyName, method, signedAt: now, signedMinutesSha256: s.minutesSha256 },
        });
      });
    } else {
      const reason = input.reason?.trim();
      if (!reason) throw new BadRequestException({ error: 'REASON_REQUIRED', message: 'Un motif est obligatoire en cas de refus ou de contestation' });
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.boundaryInvitee.update({
          where: { id: inviteeId },
          data: { signature: input.decision, signedAt: now, signedMinutesSha256: s.minutesSha256, refusalReason: reason, otpHash: null },
        });
        await this.events.append(tx, {
          eventType: input.decision === 'CONTESTE' ? EventTypes.BOUNDARY_PARTY_CONTESTED : EventTypes.BOUNDARY_PARTY_REFUSED,
          entityType: 'BOUNDARY_SURVEY',
          entityId: id,
          dossierId: s.dossierId,
          newState: { inviteeId, party: partyName, decision: input.decision },
          reason,
        });
      });
    }
    return this.get(user, id);
  }

  /**
   * Constate l'issue du PV (EF-FO-13) :
   * - CONTESTE → bascule le dossier en Opposition / litige (E22) ;
   * - CARENCE → PV de carence (une nouvelle convocation round + 1 pourra être ouverte) ;
   * - PV_SIGNE → toutes les parties présentes ont statué et le géomètre a signé.
   */
  async finalizeOutcome(user: AuthUser, id: string, note?: string | null) {
    const s = await this.load(user, id);
    if (s.status !== 'PV_EN_SIGNATURE') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Le procès-verbal doit être en signature pour en constater l’issue' });
    const out = boundaryOutcome(
      s.invitees.map((i) => ({ name: PARTY_NAME(i.dossierParty.party), attendance: i.attendance, signature: i.signature })),
      !!s.surveyorSignedAt,
    );
    if (!out.ok) {
      throw new ConflictException({
        error: out.error,
        message: out.error === 'SURVEYOR_SIGNATURE_REQUIRED' ? 'La signature du géomètre-expert est requise' : `Des parties présentes n’ont pas encore signé : ${out.pending.join(', ')}`,
        pending: out.pending,
      });
    }

    const now = new Date();
    const outcomeNote = note?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      await tx.boundarySurvey.update({ where: { id }, data: { status: out.status, outcomeAt: now, outcomeNote } });
      await this.events.append(tx, {
        eventType: EventTypes.BOUNDARY_OUTCOME,
        entityType: 'BOUNDARY_SURVEY',
        entityId: id,
        dossierId: s.dossierId,
        oldState: { status: s.status },
        newState: { status: out.status, absent: out.absent, refused: out.refused, contested: out.contested },
        reason: outcomeNote,
      });
      if (out.status === 'CONTESTE') {
        const reason = `Opposition lors du bornage ${s.number} (${out.contested.join(', ')})${outcomeNote ? ` — ${outcomeNote}` : ''}`;
        await this.states.enterDispute(tx, s.dossierId, reason, user);
      }
    });
    return this.get(user, id);
  }

  /** Ouvre une nouvelle séance (round + 1) à la suite d'un PV de carence ou d'une contestation (EF-FO-13). */
  async reconvene(user: AuthUser, id: string, input: { scheduledAt?: Date | null; place?: string | null; noticeDays?: number | null; surveyorId?: string | null }) {
    const s = await this.load(user, id);
    if (!['CARENCE', 'CONTESTE'].includes(s.status)) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: 'Une nouvelle convocation ne s’ouvre qu’après une carence ou une contestation' });
    }
    if (s.next) throw new ConflictException({ error: 'ALREADY_RECONVENED', message: `Une séance suivante (${s.next.number}) a déjà été ouverte` });
    if (input.surveyorId) await this.assertActiveUser(input.surveyorId);

    const newId = await this.prisma.$transaction(async (tx) => {
      const number = await this.nextNumber(tx);
      const next = await tx.boundarySurvey.create({
        data: {
          number,
          dossierId: s.dossierId,
          landObjectId: s.landObjectId,
          round: s.round + 1,
          previousId: s.id,
          scheduledAt: input.scheduledAt ?? null,
          place: input.place !== undefined ? input.place?.trim() || null : s.place,
          noticeDays: input.noticeDays ?? s.noticeDays,
          surveyorId: input.surveyorId !== undefined ? input.surveyorId : s.surveyorId,
          createdById: user.id,
          invitees: s.invitees.length ? { create: s.invitees.map((i) => ({ dossierPartyId: i.dossierPartyId })) } : undefined,
        },
      });
      await this.events.append(tx, {
        eventType: EventTypes.BOUNDARY_RECONVENED,
        entityType: 'BOUNDARY_SURVEY',
        entityId: next.id,
        dossierId: s.dossierId,
        newState: { number, round: next.round, previousId: s.id, previousNumber: s.number, invitees: s.invitees.length },
      });
      return next.id;
    });
    return this.get(user, newId);
  }

  /** Clôture d'une séance de bornage dont le PV est signé. */
  async close(user: AuthUser, id: string) {
    const s = await this.load(user, id);
    if (s.status !== 'PV_SIGNE') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Seule une séance au PV signé peut être close' });
    await this.prisma.$transaction(async (tx) => {
      await tx.boundarySurvey.update({ where: { id }, data: { status: 'CLOS', closedAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.BOUNDARY_CLOSED, entityType: 'BOUNDARY_SURVEY', entityId: id, dossierId: s.dossierId, oldState: { status: s.status }, newState: { status: 'CLOS' } });
    });
    return this.get(user, id);
  }

  /** Annulation motivée d'une séance non close. */
  async cancel(user: AuthUser, id: string, reason: string) {
    const s = await this.load(user, id);
    if (s.status === 'CLOS' || s.status === 'ANNULE') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Cette séance est déjà close ou annulée' });
    await this.prisma.$transaction(async (tx) => {
      await tx.boundarySurvey.update({ where: { id }, data: { status: 'ANNULE', cancelledAt: new Date(), cancelReason: reason.trim() } });
      await this.events.append(tx, { eventType: EventTypes.BOUNDARY_CANCELLED, entityType: 'BOUNDARY_SURVEY', entityId: id, dossierId: s.dossierId, oldState: { status: s.status }, newState: { status: 'ANNULE' }, reason: reason.trim() });
    });
    return this.get(user, id);
  }

  // --- Internes ----------------------------------------------------------------------------------

  private async load(user: AuthUser, id: string): Promise<Row> {
    const s = await this.prisma.boundarySurvey.findUnique({ where: { id }, include });
    if (!s) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Séance de bornage introuvable' });
    await this.scope.assertDossierAccess(user, s.dossierId);
    return s;
  }

  private async nextNumber(tx: Tx): Promise<string> {
    const year = new Date().getUTCFullYear();
    const [seq] = await tx.$queryRaw<{ lastValue: number }[]>`
      INSERT INTO reference_sequences ("key", "lastValue") VALUES (${`BOUNDARY:${year}`}, 1)
      ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
      RETURNING "lastValue"`;
    return boundaryNumber(year, seq.lastValue);
  }

  private async assertLinkedParcel(dossierId: string, landObjectId: string) {
    const link = await this.prisma.dossierLandObject.findUnique({ where: { dossierId_landObjectId: { dossierId, landObjectId } }, select: { landObjectId: true } });
    if (!link) throw new BadRequestException({ error: 'PARCEL_NOT_IN_DOSSIER', message: 'La parcelle indiquée n’est pas rattachée à ce dossier' });
  }

  private async assertActiveUser(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, select: { deactivatedAt: true } });
    if (!u || u.deactivatedAt) throw new BadRequestException({ error: 'SURVEYOR_NOT_FOUND', message: 'Géomètre introuvable ou inactif' });
  }

  private serialize(s: Row) {
    const convokedDates = s.invitees.map((i) => i.convokedAt).filter((d): d is Date => !!d);
    const latestConvoked = convokedDates.length === s.invitees.length && convokedDates.length > 0 ? new Date(Math.max(...convokedDates.map((d) => d.getTime()))) : null;
    const noticeOk = latestConvoked && s.scheduledAt ? noticeRespected(latestConvoked, s.scheduledAt, s.noticeDays) : null;
    const outcomePreview = s.status === 'PV_EN_SIGNATURE'
      ? boundaryOutcome(
          s.invitees.map((i) => ({ name: PARTY_NAME(i.dossierParty.party), attendance: i.attendance, signature: i.signature })),
          !!s.surveyorSignedAt,
        )
      : null;

    return {
      ...s,
      statusLabel: BOUNDARY_STATUS_LABELS[s.status],
      noticeOk,
      smsConfigured: this.channels.smsConfigured,
      outcomePreview,
      invitees: s.invitees.map((i) => {
        const { otpHash: _h, ...rest } = i;
        return {
          ...rest,
          otpActive: !!i.otpHash && !!i.otpExpiresAt && i.otpExpiresAt.getTime() > Date.now(),
          maskedPhone: i.dossierParty.party.phone ? maskPhone(i.dossierParty.party.phone) : null,
        };
      }),
    };
  }
}
