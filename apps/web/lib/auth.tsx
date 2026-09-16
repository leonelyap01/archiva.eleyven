'use client';

import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import { api } from './api';
import type { AuthUser, TenantSummary } from './types';

interface Me {
  user: AuthUser;
  tenant: TenantSummary;
  scope: { global: boolean; userCount: number; orgUnitCount: number; branchIds: string[] };
}

const Ctx = createContext<Me | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), staleTime: 60_000 });
  if (isLoading) return <div className="p-8 text-sm text-slate-500">Chargement de votre session…</div>;
  if (error || !data) return <div className="p-8 text-sm text-red-700">Session indisponible. <a className="underline" href="/login">Se reconnecter</a></div>;
  return <Ctx.Provider value={data}>{children}</Ctx.Provider>;
}

export function useMe(): Me {
  const v = useContext(Ctx);
  if (!v) throw new Error('useMe hors AuthProvider');
  return v;
}

export function useCan() {
  const { user } = useMe();
  return (code: string) => user.permissions.includes('*') || user.permissions.includes(code);
}
