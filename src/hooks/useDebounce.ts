import { useEffect, useState } from 'react';

/**
 * Debounces a rapidly changing value (such as a live table search query)
 * to avoid filtering thousands of rows on every single keystroke.
 */
export function useDebounce<T>(value: T, delayMs = 180): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedValue(value);
    }, delayMs);

    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debouncedValue;
}
