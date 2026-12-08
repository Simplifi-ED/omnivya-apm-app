import { useEffect, useRef } from 'react';

export function useMonitoringPageTransition<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const element = ref.current;
    if (!element || typeof element.animate !== 'function') {
      return;
    }

    const animation = element.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 140,
      easing: 'ease-out',
    });

    return () => animation.cancel();
  }, []);

  return ref;
}
