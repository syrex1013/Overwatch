import * as ProgressPrimitive from '@radix-ui/react-progress';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

export function Progress({
  value,
  indeterminate = false,
  className,
  indicatorClassName,
  ...props
}: Omit<React.ComponentProps<typeof ProgressPrimitive.Root>, 'value'> & {
  value?: number | null;
  indeterminate?: boolean;
  indicatorClassName?: string;
}) {
  const reduce = useReducedMotion();
  const v = indeterminate ? null : Math.max(0, Math.min(100, value ?? 0));
  return (
    <ProgressPrimitive.Root
      value={v}
      className={cn('relative h-1.5 w-full overflow-hidden rounded-full bg-surface-2', className)}
      {...props}
    >
      {indeterminate ? (
        <motion.div
          aria-hidden="true"
          className={cn('absolute inset-y-0 w-2/5 rounded-full bg-accent', indicatorClassName)}
          initial={{ x: '-110%' }}
          animate={reduce ? { x: '90%', opacity: [0.4, 1, 0.4] } : { x: ['-110%', '280%'] }}
          transition={
            reduce
              ? { duration: 1.8, ease: 'easeInOut', repeat: Infinity, repeatType: 'mirror' }
              : { duration: 1.4, ease: 'easeInOut', repeat: Infinity }
          }
        />
      ) : (
        <motion.div
          aria-hidden="true"
          className={cn('h-full rounded-full bg-accent', indicatorClassName)}
          initial={false}
          animate={{ width: `${v}%` }}
          transition={{ type: 'spring', stiffness: 90, damping: 20, mass: 0.6 }}
        />
      )}
    </ProgressPrimitive.Root>
  );
}
