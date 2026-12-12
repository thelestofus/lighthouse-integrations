export function errorClassOf(error: unknown): string | undefined {
  if (error === undefined) return undefined;
  return error instanceof Error ? error.constructor.name : typeof error;
}
