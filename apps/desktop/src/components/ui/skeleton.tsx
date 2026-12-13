import { cn } from '../../lib/utils';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'rounded-md bg-white/10 motion-safe:animate-pulse',
        className,
      )}
    />
  );
}

export function MetricCardSkeleton() {
  return (
    <div className="vox-metric">
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-3 w-20 max-w-full" />
        <Skeleton className="size-7 rounded-md shrink-0" />
      </div>
      <Skeleton className="mt-3 h-7 w-24 max-w-full" />
    </div>
  );
}

export function ListCardSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bg-[#101612] border border-white/12 rounded-lg p-5 flex min-w-0 flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full min-w-0 space-y-2.5 flex-1">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-4 w-40 min-w-0" />
              <Skeleton className="h-5 w-24 min-w-0 rounded-full" />
            </div>
            <Skeleton className="h-3 w-64 max-w-full" />
            <Skeleton className="h-3 w-48 max-w-full" />
          </div>
          <div className="flex max-w-full items-center gap-2.5">
            <Skeleton className="h-6 w-24 min-w-0" />
            <Skeleton className="h-8 w-20 min-w-0 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="bg-[#101612] border border-white/12 rounded-lg overflow-hidden">
      <div className="bg-[#080d0a] border-b border-white/12 px-4 py-3 flex gap-4">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton key={i} className="h-3.5 flex-1" />
        ))}
      </div>
      <div className="divide-y divide-white/10">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="px-4 py-3.5 flex gap-4 items-center">
            {Array.from({ length: cols }).map((_, c) => (
              <Skeleton key={c} className="h-3.5 flex-1" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
