import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn('inline-flex items-center gap-1 rounded-md border border-border bg-surface p-0.5', className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn('cursor-pointer rounded px-3 py-1 text-xs font-medium text-muted transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-accent data-[state=active]:bg-surface-2 data-[state=active]:text-accent', className)}
      {...props} />
  );
}

export const TabsContent = TabsPrimitive.Content;
