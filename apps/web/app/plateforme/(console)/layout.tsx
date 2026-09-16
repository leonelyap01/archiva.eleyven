import type { ReactNode } from 'react';
import { PlatformShell } from '@/components/platform-shell';

export const metadata = { title: 'Console plateforme' };

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <PlatformShell>{children}</PlatformShell>;
}
