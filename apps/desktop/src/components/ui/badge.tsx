import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'border-[#01FF66]/55 bg-[#01FF66]/10 text-[#8dffbd]',
        secondary: 'border-white/12 bg-[#101612] text-[#a7b5ab]',
        brass: 'border-[#01FF66] bg-[#01FF66] text-black',
        destructive: 'border-red-200 bg-red-50 text-red-700',
        info: 'border-white/12 bg-[#101612] text-[#f4faf5]',
        outline: 'border-white/35 text-[#f4faf5]',
      },
    },
    defaultVariants: {
      variant: 'secondary',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
