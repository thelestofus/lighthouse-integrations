const logged = new WeakSet<object>();

export function markLogged<T extends Error>(error: T): T {
  logged.add(error);
  return error;
}

export function isLogged(error: unknown): boolean {
  return typeof error === 'object' && error !== null && logged.has(error);
}
