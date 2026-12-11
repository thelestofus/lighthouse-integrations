export class QueryTimeoutError extends Error {
  constructor() {
    super('The query exceeded the execution time limit');
  }
}
