import { motion, useReducedMotion } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Progress } from './progress';

export function Spinner({
  size = 16,
  className,
  label = 'Loading',
}: {
  size?: number;
  className?: string;
  /** Accessible name; the spinner itself is decorative next to visible text. */
  label?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.span
      role="status"
      aria-label={label}
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      animate={reduce ? undefined : { rotate: 360 }}
      transition={{ duration: 0.9, ease: 'linear', repeat: Infinity }}
    >
      <Loader2 size={size} aria-hidden="true" />
    </motion.span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      aria-hidden="true"
      className={cn('rounded-md bg-surface-2', className)}
      animate={reduce ? undefined : { opacity: [0.5, 1, 0.5] }}
      transition={{ duration: 1.6, ease: 'easeInOut', repeat: Infinity }}
    />
  );
}

/** Centered loading block for lazy views and queries: spinner, label, progress. */
export function LoadingState({
  label = 'Loading…',
  description,
  indeterminate = true,
  className,
}: {
  label?: string;
  description?: string;
  indeterminate?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex h-full min-h-40 flex-col items-center justify-center gap-3 p-8 text-center', className)}
    >
      <Spinner size={26} className="text-accent" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-fg">{label}</p>
        {description && <p className="text-xs text-muted">{description}</p>}
      </div>
      {indeterminate && <Progress indeterminate className="w-52 max-w-full" aria-label={label} />}
    </div>
  );
}
