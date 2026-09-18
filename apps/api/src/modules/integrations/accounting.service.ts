import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { AccountingPlan, buildJournal, journalCsv } from './integration-rules';

const num = (d: Prisma.Decimal | null) => (d === null ? 0 : Number(d));

/**
 * Export comptable (CDC §15 « export/intégration vers un système comptable ») : journaux des ventes
 * et de trésorerie au plan SYSCOHADA, comptes paramétrables par le cabinet. Lecture seule des
 * factures et règlements ; chaque export est tracé.
 */
@Injectable()
export class AccountingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly events: EventLogService,
  ) {}

  async plan(): Promise<AccountingPlan> {
    const get = (k: string) => this.settings.get<string>(k).then(String);
    const [clients, sales, vat, bank, cash, mobileMoney, salesJournal, treasuryJournal] = await Promise.all(['compta.compte_clients', 'compta.compte_ventes', 'compta.compte_tva', 'compta.compte_banque', 'compta.compte_caisse', 'compta.compte_mobile_money', 'compta.journal_ventes', 'compta.journal_tresorerie'].map(get));
    return { clients, sales, vat, bank, cash, mobileMoney, salesJournal, treasuryJournal };
  }

  async journal(from: Date, to: Date, channel: 'WEB' | 'API') {
    const invoices = await this.prisma.invoice.findMany({
      where: {
        number: { not: null },
        issuedAt: { not: null },
        OR: [{ issuedAt: { gte: from, lte: to } }, { cancelledAt: { gte: from, lte: to } }, { payments: { some: { OR: [{ paidAt: { gte: from, lte: to } }, { cancelledAt: { gte: from, lte: to } }] } } }],
      },
      include: { client: { select: { code: true, name: true, firstName: true } }, dossier: { select: { reference: true } }, payments: { orderBy: { paidAt: 'asc' } } },
      take: 20_000,
    });
    const lines = buildJournal(
      invoices.map((i) => ({
        number: i.number!,
        issuedAt: i.issuedAt!,
        cancelledAt: i.cancelledAt,
        subtotal: num(i.subtotal),
        taxAmount: num(i.taxAmount),
        total: num(i.total),
        clientCode: i.client.code,
        clientName: `${i.client.name}${i.client.firstName ? ` ${i.client.firstName}` : ''}`,
        dossier: i.dossier.reference,
        payments: i.payments.map((p) => ({ paidAt: p.paidAt, amount: num(p.amount), method: p.method, reference: p.reference, cancelledAt: p.cancelledAt })),
      })),
      await this.plan(),
      from,
      to,
    );
    await this.events.appendNow({ eventType: EventTypes.INTEGRATION_ACCOUNTING_EXPORTED, entityType: 'INTEGRATION', entityId: '00000000-0000-0000-0000-000000000000', newState: { from, to, lines: lines.length, channel } });
    return lines;
  }

  async journalCsv(from: Date, to: Date, channel: 'WEB' | 'API') {
    return journalCsv(await this.journal(from, to, channel));
  }
}
