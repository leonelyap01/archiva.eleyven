import { HierarchyLevel } from '@prisma/client';

/** Utilisateur authentifié, attaché à la requête par le garde JWT. */
export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  hierarchyLevel: HierarchyLevel;
  orgUnitId: string | null;
  branchId: string | null;
  managerId: string | null;
  roles: string[];
  permissions: string[];
  sessionId: string;
  mustChangePassword: boolean;
  mfaEnabled?: boolean;
  /** Code du cabinet de la session. */
  tenant: string;
}

export const ALL_PERMISSIONS = '*';

export function hasPermission(user: AuthUser, code: string): boolean {
  return user.permissions.includes(ALL_PERMISSIONS) || user.permissions.includes(code);
}

/** Ordre hiérarchique (CDC §6). */
export const LEVEL_ORDER: HierarchyLevel[] = ['EMPLOYE', 'N1', 'N2', 'DIRECTION', 'DG', 'DGG', 'PDG'];

export function levelAtLeast(level: HierarchyLevel, min: HierarchyLevel): boolean {
  return LEVEL_ORDER.indexOf(level) >= LEVEL_ORDER.indexOf(min);
}

export interface JwtPayload {
  sub: string;
  sid: string;
  /** Code du cabinet (tenant) de la session. */
  tid: string;
}
