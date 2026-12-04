export function getNextRovingTabValue<T extends string>(
  key: string,
  values: readonly T[],
  current: T,
): T | null {
  if (values.length === 0) return null;
  const foundIndex = values.indexOf(current);
  const currentIndex = foundIndex < 0 ? 0 : foundIndex;

  if (key === 'Home') return values[0];
  if (key === 'End') return values[values.length - 1];
  if (key === 'ArrowRight') return values[(currentIndex + 1) % values.length];
  if (key === 'ArrowLeft') return values[(currentIndex - 1 + values.length) % values.length];
  return null;
}
