'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { ToastProvider } from '@/components/toast';
import { registerServiceWorker } from '@/lib/pwa';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 15_000, retry: (count, err) => count < 2 && !(err as { status?: number }).status, refetchOnWindowFocus: true } },
      }),
  );
  // Application installable et utilisable hors ligne (L9).
  useEffect(() => registerServiceWorker(), []);
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}
