import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { modalVariants, overlayVariants } from '@/lib/motion';

/**
 * Accessible modal on Radix Dialog (focus trap, Escape, scroll lock)
 * with Framer Motion enter/exit. Close requests are ignored while
 * `closable` is false, so a running task cannot be dismissed by accident.
 */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  closable = true,
  className,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  closable?: boolean;
  className?: string;
}) {
  const requestClose = (next: boolean) => {
    if (!next && !closable) return;
    onOpenChange(next);
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={requestClose}>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-50 bg-black/60"
                variants={overlayVariants}
                initial="initial"
                animate="animate"
                exit="exit"
              />
            </DialogPrimitive.Overlay>
            <div className="pointer-events-none fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
              <DialogPrimitive.Content
                asChild
                forceMount
                onEscapeKeyDown={(e) => { if (!closable) e.preventDefault(); }}
                onInteractOutside={(e) => { if (!closable) e.preventDefault(); }}
              >
                <motion.div
                  variants={modalVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className={cn(
                    'pointer-events-auto flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-xl border border-border bg-surface shadow-2xl outline-none sm:rounded-xl sm:max-w-lg',
                    className,
                  )}
                >
                  <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
                    <div className="min-w-0">
                      <DialogPrimitive.Title className="text-base font-semibold text-fg">
                        {title}
                      </DialogPrimitive.Title>
                      {description ? (
                        <DialogPrimitive.Description className="mt-0.5 text-xs text-muted">
                          {description}
                        </DialogPrimitive.Description>
                      ) : (
                        <DialogPrimitive.Description className="sr-only">{typeof title === 'string' ? title : 'Dialog'}</DialogPrimitive.Description>
                      )}
                    </div>
                    {closable && (
                      <DialogPrimitive.Close asChild>
                        <button
                          type="button"
                          aria-label="Close dialog"
                          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <X size={16} />
                        </button>
                      </DialogPrimitive.Close>
                    )}
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
                  {footer && <div className="border-t border-border">{footer}</div>}
                </motion.div>
              </DialogPrimitive.Content>
            </div>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}
