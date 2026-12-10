import type { Transition, Variants } from 'framer-motion';

/** Shared easing: fast start, soft settle. Keep movement small and purposeful. */
export const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const transition: Transition = { duration: 0.22, ease: EASE };

/** View switch: short fade with a few pixels of travel. */
export const viewVariants: Variants = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE } },
  exit: { opacity: 0, y: -4, transition: { duration: 0.14, ease: EASE } },
};

export const overlayVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.18, ease: EASE } },
  exit: { opacity: 0, transition: { duration: 0.16, ease: EASE } },
};

export const modalVariants: Variants = {
  initial: { opacity: 0, y: 10, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.24, ease: EASE } },
  exit: { opacity: 0, y: 6, scale: 0.985, transition: { duration: 0.16, ease: EASE } },
};

/** Small staggered entrance for result lists only — not whole pages. */
export const listItemVariants: Variants = {
  initial: { opacity: 0, y: 8 },
  animate: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.24, ease: EASE, delay: Math.min(i, 8) * 0.045 },
  }),
};

export const popVariants: Variants = {
  initial: { opacity: 0, y: 8, scale: 0.99 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.2, ease: EASE } },
  exit: { opacity: 0, y: 4, scale: 0.995, transition: { duration: 0.14, ease: EASE } },
};
