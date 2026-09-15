import { Prisma } from '@prisma/client';

/** Projection publique d'un utilisateur (jamais de hash ni de compteurs de sécurité). */
export const userPublicSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  jobTitle: true,
  hierarchyLevel: true,
} satisfies Prisma.UserSelect;

export const userSummarySelect = {
  ...userPublicSelect,
  phone: true,
  matricule: true,
  orgUnitId: true,
  branchId: true,
  managerId: true,
  hourlyCost: true,
  mustChangePassword: true,
  lastLoginAt: true,
  lockedUntil: true,
  deactivatedAt: true,
  createdAt: true,
  updatedAt: true,
  orgUnit: { select: { id: true, code: true, name: true } },
  branch: { select: { id: true, code: true, name: true } },
  manager: { select: { id: true, firstName: true, lastName: true } },
  roles: { select: { role: { select: { code: true, name: true } } } },
} satisfies Prisma.UserSelect;

export const refSelect = { id: true, code: true, name: true } as const;
