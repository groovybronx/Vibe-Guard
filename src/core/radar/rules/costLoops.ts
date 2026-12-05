import { parse } from '@babel/parser';
import { t } from '../../i18n';
import type { DiagnosticFinding, TextRange } from '../../types';
import type { RadarRuleInput } from './clientEnvExposure';

interface AstLocation {
  start: { line: number; column: number };
  end: { line: number; column: number };
}

type AstFieldValue =
  | AstNode
  | Array<AstNode | null | undefined>
  | AstLocation
  | string
  | number
  | boolean
  | null
  | undefined;

interface AstNode {
  type: string;
  loc?: AstLocation | null;
  name?: string;
  operator?: string;
  callee?: AstNode | null;
  object?: AstNode | null;
  property?: AstNode | null;
  argument?: AstNode | null;
  left?: AstNode | null;
  elements?: Array<AstNode | null>;
  arguments?: Array<AstNode | null>;
  [key: string]: AstFieldValue;
}

const NETWORK_CALLEE_NAMES = new Set([
  'fetch',
  'axios',
  'generateText',
  'streamText',
  'generateObject',
]);

const AI_SDK_OBJECT_NAMES = new Set(['openai', 'anthropic', 'axios', 'ai']);

function isAstNode(value: AstFieldValue): value is AstNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'type' in value;
}

function isCallNode(node: AstNode): boolean {
  return node.type === 'CallExpression' || node.type === 'OptionalCallExpression';
}

function isMemberNode(node: AstNode): boolean {
  return node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
}

/**
 * Walks an AST depth-first and stops immediately when `visitor` returns `true`.
 */
function walkAst(node: AstFieldValue, visitor: (n: AstNode) => boolean | void): boolean {
  if (!isAstNode(node)) {
    return false;
  }
  if (visitor(node) === true) {
    return true;
  }

  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') {
      continue;
    }
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (walkAst(item, visitor)) {
          return true;
        }
      }
    } else if (isAstNode(child)) {
      if (walkAst(child, visitor)) {
        return true;
      }
    }
  }
  return false;
}

function toTextRange(loc: AstLocation | null | undefined, fallbackLine = 0): TextRange {
  if (!loc) {
    return {
      start: { line: fallbackLine, character: 0 },
      end: { line: fallbackLine, character: 1 },
    };
  }
  return {
    start: { line: Math.max(0, loc.start.line - 1), character: Math.max(0, loc.start.column) },
    end: { line: Math.max(0, loc.end.line - 1), character: Math.max(0, loc.end.column) },
  };
}

function getCalleeName(callee: AstFieldValue): string | null {
  if (!isAstNode(callee)) {
    return null;
  }
  if (callee.type === 'Identifier' && typeof callee.name === 'string') {
    return callee.name;
  }
  if (isMemberNode(callee)) {
    const objName = getRootObjectName(callee.object);
    const prop = isAstNode(callee.property) ? callee.property : null;
    const propName = prop && typeof prop.name === 'string' ? prop.name : null;
    if (objName && propName) {
      return `${objName}.${propName}`;
    }
  }
  return null;
}

function getRootObjectName(node: AstFieldValue): string | null {
  if (!isAstNode(node)) {
    return null;
  }
  if (node.type === 'Identifier' && typeof node.name === 'string') {
    return node.name;
  }
  if (isMemberNode(node)) {
    return getRootObjectName(node.object);
  }
  return null;
}

function containsNetworkOrAiCall(callbackNode: AstNode): boolean {
  let found = false;
  walkAst(callbackNode, (n) => {
    if (!isCallNode(n)) {
      return false;
    }
    const name = getCalleeName(n.callee);
    if (!name) {
      return false;
    }
    if (NETWORK_CALLEE_NAMES.has(name)) {
      found = true;
      return true;
    }
    const rootObj = name.split('.')[0] ?? '';
    if (AI_SDK_OBJECT_NAMES.has(rootObj)) {
      found = true;
      return true;
    }
    return false;
  });
  return found;
}

function isExplicitUndefinedDependencyArg(arg: AstFieldValue): boolean {
  if (!isAstNode(arg)) {
    return false;
  }
  if (arg.type === 'Identifier' && arg.name === 'undefined') {
    return true;
  }
  if (arg.type === 'UnaryExpression' && arg.operator === 'void') {
    return true;
  }
  return false;
}

function extractDependencyNames(depsArrayNode: AstFieldValue): string[] {
  if (!isAstNode(depsArrayNode) || depsArrayNode.type !== 'ArrayExpression') {
    return [];
  }
  const elements = depsArrayNode.elements;
  if (!Array.isArray(elements)) {
    return [];
  }
  const names: string[] = [];
  for (const el of elements) {
    if (isAstNode(el) && el.type === 'Identifier' && typeof el.name === 'string') {
      names.push(el.name);
    }
  }
  return names;
}

function findMutatedDependency(callbackNode: AstNode, deps: readonly string[]): string | null {
  if (deps.length === 0) {
    return null;
  }

  const setterToDep = new Map<string, string>();
  const depSet = new Set(deps);
  for (const dep of deps) {
    if (dep.length > 0) {
      const setterName = `set${dep[0].toUpperCase()}${dep.slice(1)}`;
      setterToDep.set(setterName, dep);
    }
  }

  let mutated: string | null = null;
  walkAst(callbackNode, (n) => {
    if (isCallNode(n) && isAstNode(n.callee) && n.callee.type === 'Identifier') {
      const calleeName = typeof n.callee.name === 'string' ? n.callee.name : '';
      const targetDep = setterToDep.get(calleeName);
      if (targetDep) {
        mutated = targetDep;
        return true;
      }
    } else if (n.type === 'UpdateExpression' && isAstNode(n.argument)) {
      const argName = typeof n.argument.name === 'string' ? n.argument.name : '';
      if (depSet.has(argName)) {
        mutated = argName;
        return true;
      }
    } else if (n.type === 'AssignmentExpression' && isAstNode(n.left)) {
      const leftName = typeof n.left.name === 'string' ? n.left.name : '';
      if (depSet.has(leftName)) {
        mutated = leftName;
        return true;
      }
    }
    return false;
  });

  return mutated;
}

/**
 * Detects network/AI SDK calls inside `useEffect` without a dependency array
 * (or with an explicit `undefined` dependency argument) or mutating one of
 * their own dependencies (infinite cost loops).
 */
export function checkCostLoops({ filePath, content }: RadarRuleInput): DiagnosticFinding[] {
  if (!content.includes('useEffect')) {
    return [];
  }

  let ast: AstNode;
  try {
    ast = parse(content, {
      sourceType: 'module',
      plugins: ['typescript', 'jsx'],
      errorRecovery: true,
    }) as object as AstNode;
  } catch {
    return [];
  }

  const lines = content.split(/\r?\n/);
  const findings: DiagnosticFinding[] = [];

  walkAst(ast, (node) => {
    if (!isCallNode(node)) {
      return;
    }

    const calleeName = getCalleeName(node.callee);
    if (calleeName !== 'useEffect' && calleeName !== 'React.useEffect') {
      return;
    }

    const args = Array.isArray(node.arguments) ? node.arguments : [];
    const callback = args[0];
    if (!isAstNode(callback)) {
      return;
    }

    if (!containsNetworkOrAiCall(callback)) {
      return;
    }

    const range = toTextRange(node.loc);
    const snippetLine = lines[range.start.line]?.trim() ?? 'useEffect(...)';

    if (args.length < 2 || isExplicitUndefinedDependencyArg(args[1])) {
      findings.push({
        ruleId: 'cost-loops/missing-deps',
        severity: 'critical',
        range,
        riskSummary: t('radar.costLoops.missingDeps.risk'),
        impactSummary: t('radar.costLoops.missingDeps.impact'),
        fixContext: {
          filePath,
          snippet: snippetLine,
          ruleDescription: t('radar.costLoops.missingDeps.ruleDesc'),
          suggestedAction: t('radar.costLoops.missingDeps.action'),
        },
      });
      return;
    }

    const deps = extractDependencyNames(args[1]);
    const mutatedDep = findMutatedDependency(callback, deps);
    if (mutatedDep) {
      findings.push({
        ruleId: 'cost-loops/mutated-dependency',
        severity: 'critical',
        range,
        riskSummary: t('radar.costLoops.mutatedDep.risk', { dep: mutatedDep }),
        impactSummary: t('radar.costLoops.mutatedDep.impact'),
        fixContext: {
          filePath,
          snippet: snippetLine,
          ruleDescription: t('radar.costLoops.mutatedDep.ruleDesc', { dep: mutatedDep }),
          suggestedAction: t('radar.costLoops.mutatedDep.action', { dep: mutatedDep }),
        },
      });
    }
  });

  return findings;
}
