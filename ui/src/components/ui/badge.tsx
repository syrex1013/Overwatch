import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva('inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider', {
  variants: {
    tone: {
      neutral: 'border-border text-muted',
      accent: 'border-accent/40 bg-accent/10 text-accent',
      ok: 'border-ok/40 bg-ok/10 text-ok',
      warn: 'border-warn/40 bg-warn/10 text-warn',
      danger: 'border-danger/40 bg-danger/10 text-danger',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
