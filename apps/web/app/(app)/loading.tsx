import { Skeleton } from '@/components/ui';

export default function Loading() {
  return (
    <div className="space-y-4">
      <div className="skeleton h-7 w-64" />
      <div className="skeleton h-4 w-96" />
      <div className="card p-5"><Skeleton rows={4} /></div>
    </div>
  );
}
