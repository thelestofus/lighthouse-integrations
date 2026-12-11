export const ANALYTICS_SCHEMA = 'analytics';

export const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([
  'count',
  'sum',
  'avg',
  'min',
  'max',
  'bool_and',
  'bool_or',
  'string_agg',
  'coalesce',
  'nullif',
  'greatest',
  'least',
  'abs',
  'round',
  'ceil',
  'ceiling',
  'floor',
  'lower',
  'upper',
  'initcap',
  'length',
  'char_length',
  'trim',
  'ltrim',
  'rtrim',
  'btrim',
  'replace',
  'concat',
  'concat_ws',
  'left',
  'right',
  'split_part',
  'substr',
  'date_trunc',
  'date_part',
  'to_char',
  'age',
  'now',
  'row_number',
  'rank',
  'dense_rank',
]);

export const ALLOWED_VALUE_KEYWORDS: ReadonlySet<string> = new Set([
  'current_date',
  'current_timestamp',
  'current_time',
  'localtimestamp',
  'localtime',
]);

export const ALLOWED_ROOT_STATEMENTS: ReadonlySet<string> = new Set([
  'select',
  'union',
  'union all',
  'with',
  'with recursive',
]);

export const FORBIDDEN_NESTED_STATEMENTS: ReadonlySet<string> = new Set([
  'insert',
  'update',
  'delete',
]);
