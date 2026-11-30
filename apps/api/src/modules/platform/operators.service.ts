import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { hash as argonHash } from '@node-rs/argon2';
import { PlatformPrisma, PlatformPrismaService } from '../../common/platform/platform-prisma.service';
import { assertPasswordPolicy } from '../auth/auth.service';
import { PlatformAuthService } from './platform-auth';
import { PlatformEventsService, PlatformEventTypes } from './platform-events.service';

const operatorSelect = { id: true, email: true, firstName: true, lastName: true, active: true, lastLoginAt: true, createdAt: true } as const;

/** Opérateurs de la plateforme (équipe ARCHIVA). */
@Injectable()
export class OperatorsService {
  constructor(
    private readonly platform: PlatformPrismaService,
    private readonly events: PlatformEventsService,
    private readonly auth: PlatformAuthService,
  ) {}

  list() {
    return this.platform.platformUser.findMany({ select: operatorSelect, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] });
  }

  async create(input: { email: string; firstName: string; lastName: string; password: string }) {
    assertPasswordPolicy(input.password);
    try {
      return await this.platform.$transaction(async (tx) => {
        const op = await tx.platformUser.create({
          data: { email: input.email.toLowerCase().trim(), firstName: input.firstName, lastName: input.lastName, passwordHash: await argonHash(input.password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 }) },
          select: operatorSelect,
        });
        await this.events.append(tx, { eventType: PlatformEventTypes.OPERATOR_CREATED, entityType: 'OPERATOR', entityId: op.id, newState: { email: op.email } });
        return op;
      });
    } catch (err) {
      if (err instanceof PlatformPrisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException({ error: 'EMAIL_TAKEN', message: 'Un opérateur utilise déjà cette adresse' });
      throw err;
    }
  }

  async setActive(id: string, active: boolean, currentOperatorId: string) {
    if (id === currentOperatorId && !active) throw new BadRequestException({ error: 'SELF_DEACTIVATION', message: 'Vous ne pouvez pas désactiver votre propre compte' });
    const before = await this.platform.platformUser.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Opérateur introuvable' });
    const op = await this.platform.$transaction(async (tx) => {
      const updated = await tx.platformUser.update({ where: { id }, data: { active }, select: operatorSelect });
      await this.events.append(tx, { eventType: PlatformEventTypes.OPERATOR_UPDATED, entityType: 'OPERATOR', entityId: id, oldState: { active: before.active }, newState: { active } });
      return updated;
    });
    this.auth.invalidate(id);
    return op;
  }
}
