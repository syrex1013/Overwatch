import * as ProgressPrimitive from '@radix-ui/react-progress';
import { cn } from '@/lib/utils';

export function Progress({ value, className, indicatorClassName, ...props }:
  React.ComponentProps<typeof ProgressPrimitive.Root> & { indicatorClassName?: string }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  return (
    <ProgressPrimitive.Root value={v} className={cn('relative h-1.5 w-full overflow-hidden rounded-full bg-surface-2', className)} {...props}>
      <ProgressPrimitive.Indicator className={cn('h-full bg-accent transition-[width] duration-500', indicatorClassName)} style={{ width: `${v}%` }} />
    </ProgressPrimitive.Root>
  );
}
