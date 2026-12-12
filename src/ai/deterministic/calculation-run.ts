import { queries } from './queries.js';
import { text, type RowReader } from './query-runner.js';

export async function calculationReferenceDate(runner: RowReader): Promise<string | undefined> {
  const [run] = await runner.rows(queries.calculationRun);
  return run === undefined ? undefined : text(run, 'reference_date');
}
