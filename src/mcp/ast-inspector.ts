import {
  ALLOWED_FUNCTIONS,
  ALLOWED_VALUE_KEYWORDS,
  ANALYTICS_SCHEMA,
  FORBIDDEN_NESTED_STATEMENTS,
} from './allowed-sql.js';

interface AstNode {
  readonly type?: unknown;
  readonly [key: string]: unknown;
}

interface QualifiedName {
  readonly name: string;
  readonly schema?: string;
}

const FIELD_FUNCTION_PATTERN =
  /^(pg_|to_json|row_to_json|json|array_|xml|query_to_xml|lo_|dblink|set_config|current_setting|txid_|ts_|row$)/i;

type CteScope = ReadonlySet<string>;

function isNode(value: unknown): value is AstNode {
  return typeof value === 'object' && value !== null;
}

export class AstInspector {
  private readonly reasons = new Set<string>();
  private readonly views = new Set<string>();

  get referencedViews(): string[] {
    return [...this.views];
  }

  inspect(root: unknown): string[] {
    this.visit(root, new Set());
    return [...this.reasons];
  }

  private visit(value: unknown, scope: CteScope): void {
    if (Array.isArray(value)) {
      value.forEach((item) => this.visit(item, scope));
    } else if (isNode(value)) {
      this.visitNode(value, scope);
    }
  }

  private visitNode(node: AstNode, scope: CteScope): void {
    switch (node.type) {
      case 'with':
        return this.visitWith(node, scope);
      case 'with recursive':
        return this.visitWithRecursive(node, scope);
      case 'table':
        this.checkRelation(node.name as QualifiedName, scope);
        break;
      case 'ref':
        this.checkFieldNotation(node);
        break;
      case 'call':
        this.checkFunction(node.function as QualifiedName);
        break;
      case 'keyword':
        this.checkValueKeyword(String(node.keyword));
        break;
      case 'select':
        this.checkNoLocking(node);
        break;
      default:
        this.checkNestedStatement(node);
    }
    this.childrenOf(node).forEach((child) => this.visit(child, scope));
  }

  private childrenOf(node: AstNode): unknown[] {
    return Object.entries(node)
      .filter(([key]) => !(node.type === 'select' && key === 'for'))
      .map(([, child]) => child);
  }

  private visitWith(node: AstNode, scope: CteScope): void {
    const visible = new Set(scope);
    for (const binding of node.bind as { alias: { name: string }; statement: unknown }[]) {
      this.visit(binding.statement, visible);
      visible.add(binding.alias.name);
    }
    this.visit(node.in, visible);
  }

  private visitWithRecursive(node: AstNode, scope: CteScope): void {
    const visible = new Set(scope).add((node.alias as { name: string }).name);
    this.visit(node.bind, visible);
    this.visit(node.in, visible);
  }

  private checkRelation(name: QualifiedName, scope: CteScope): void {
    const isAnalyticsRelation = name.schema === ANALYTICS_SCHEMA;
    if (isAnalyticsRelation) this.views.add(name.name);
    const isCommonTableExpression = name.schema === undefined && scope.has(name.name);
    if (!isAnalyticsRelation && !isCommonTableExpression) {
      const qualified = name.schema === undefined ? name.name : `${name.schema}.${name.name}`;
      this.reasons.add(`Relation ${qualified} is outside schema ${ANALYTICS_SCHEMA}`);
    }
  }

  private checkFunction(callee: QualifiedName): void {
    const isAllowed = callee.schema === undefined && ALLOWED_FUNCTIONS.has(callee.name);
    if (!isAllowed) {
      const qualified = callee.schema === undefined ? callee.name : `${callee.schema}.${callee.name}`;
      this.reasons.add(`Function ${qualified} is not allowed`);
    }
  }

  private checkFieldNotation(node: AstNode): void {
    const qualified = node.table !== undefined;
    if (qualified && FIELD_FUNCTION_PATTERN.test(String(node.name))) {
      this.reasons.add(`Field notation ${String(node.name)} is not allowed`);
    }
  }

  private checkValueKeyword(keyword: string): void {
    if (!ALLOWED_VALUE_KEYWORDS.has(keyword)) {
      this.reasons.add(`Keyword ${keyword} is not allowed`);
    }
  }

  private checkNoLocking(node: AstNode): void {
    if (node.for !== undefined) {
      this.reasons.add('Locking clauses are not allowed');
    }
  }

  private checkNestedStatement(node: AstNode): void {
    if (typeof node.type === 'string' && FORBIDDEN_NESTED_STATEMENTS.has(node.type)) {
      this.reasons.add(`Statement ${node.type} is not allowed`);
    }
  }
}
