import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { currentTenant } from './tenant-context';

const MB = 1024 * 1024;

/** Quotas de la formule du cabinet (utilisateurs actifs, stockage GED). */
@Injectable()
export class QuotaService {
  constructor(private readonly prisma: PrismaService) {}

  activeUsers(db: Tx | PrismaService = this.prisma): Promise<number> {
    // Les comptes techniques des intégrations ne consomment pas de licence utilisateur.
    return db.user.count({ where: { deactivatedAt: null, serviceAccount: false } });
  }

  async storageBytes(db: Tx | PrismaService = this.prisma): Promise<number> {
    const agg = await db.documentVersion.aggregate({ _sum: { size: true } });
    return agg._sum.size ?? 0;
  }

  async assertCanAddUser(db: Tx | PrismaService = this.prisma): Promise<void> {
    const { maxUsers, plan } = currentTenant();
    if (maxUsers === null) return;
    const used = await this.activeUsers(db);
    if (used >= maxUsers) {
      throw new HttpException(
        { error: 'QUOTA_USERS', message: `Votre formule (${plan}) est limitée à ${maxUsers} utilisateurs actifs. Désactivez un compte ou changez de formule.`, used, limit: maxUsers },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
  }

  async assertStorageFor(additionalBytes: number, db: Tx | PrismaService = this.prisma): Promise<void> {
    const { storageQuotaMb, plan } = currentTenant();
    if (storageQuotaMb === null) return;
    const used = await this.storageBytes(db);
    if (used + additionalBytes > storageQuotaMb * MB) {
      throw new HttpException(
        { error: 'QUOTA_STORAGE', message: `Espace de stockage de votre formule (${plan}) épuisé : ${Math.round(used / MB)} Mo utilisés sur ${storageQuotaMb} Mo.`, usedMb: Math.round(used / MB), limitMb: storageQuotaMb },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
  }

  async usage(db: Tx | PrismaService = this.prisma) {
    const t = currentTenant();
    const [users, bytes, dossiers] = await Promise.all([this.activeUsers(db), this.storageBytes(db), db.dossier.count()]);
    return {
      users: { used: users, limit: t.maxUsers },
      storage: { usedMb: Math.round((bytes / MB) * 10) / 10, limitMb: t.storageQuotaMb },
      dossiers,
    };
  }
}
