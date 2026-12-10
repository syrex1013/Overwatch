import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { Spinner } from './spinner';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40 cursor-pointer',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-bg hover:bg-accent/85',
        outline: 'border border-border bg-surface-2 text-fg hover:border-accent/60',
        ghost: 'text-muted hover:bg-surface-2 hover:text-fg',
        link: 'text-accent underline-offset-4 hover:underline px-0',
      },
      size: { default: 'h-9 px-4', sm: 'h-7 px-2.5 text-xs', icon: 'h-8 w-8' },
    },
    defaultVariants: { variant: 'outline', size: 'default' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner and disables the button while work is running. */
  loading?: boolean;
}

export function Button({ className, variant, size, asChild, loading = false, disabled, children, type = 'button', ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={asChild ? disabled : disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && !asChild && <Spinner size={14} />}
      {children}
    </Comp>
  );
}
