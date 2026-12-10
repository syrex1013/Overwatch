import { useCallback, useEffect, useState } from 'react';

export const VIEWS = ['locate', 'globe', 'trace', 'coverage'] as const;
export type View = (typeof VIEWS)[number];

export const parseView = (hash: string): View => {
  const name = hash.replace(/^#\/?/, '');
  return (VIEWS as readonly string[]).includes(name) ? (name as View) : 'locate';
};

export function useView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>(() => parseView(window.location.hash));
  useEffect(() => {
    const onHash = () => setView(parseView(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const navigate = useCallback((next: View) => {
    window.location.hash = next;
    setView(next);
  }, []);
  return [view, navigate];
}
