import { cn } from '@/lib/utils';

export function Card({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return <section className={cn('rounded-lg border border-border bg-surface', className)} {...props} />;
}

export function CardHeader({ className, title, aside, children, ...props }:
  Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> & { title?: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className={cn('flex items-center justify-between gap-3 border-b border-border px-4 py-2.5', className)} {...props}>
      {title != null && <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{title}</h2>}
      {children}
      {aside != null && <span className="font-mono text-[11px] text-muted" aria-live="polite">{aside}</span>}
    </div>
  );
}

export function CardBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-4', className)} {...props} />;
}
