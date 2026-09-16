import { InternalServerErrorException } from '@nestjs/common';
import { RequestContextStore } from '../context/request-context';

export type PlanCode = 'ESSAI' | 'ESSENTIEL' | 'PROFESSIONNEL' | 'ENTREPRISE';
export type TenantStatusCode = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED' | 'ARCHIVED';

/** Cabinet courant, tel que résolu depuis le registre de la plateforme. */
export interface TenantContext {
  id: string;
  slug: string;
  name: string;
  dbName: string;
  status: TenantStatusCode;
  plan: PlanCode;
  maxUsers: number | null;
  storageQuotaMb: number | null;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  city: string | null;
}

export function currentTenant(): TenantContext {
  const tenant = RequestContextStore.get()?.tenant;
  if (!tenant) throw new InternalServerErrorException({ error: 'NO_TENANT_CONTEXT', message: 'Aucun cabinet sélectionné pour cette opération' });
  return tenant;
}

export function maybeTenant(): TenantContext | undefined {
  return RequestContextStore.get()?.tenant;
}
