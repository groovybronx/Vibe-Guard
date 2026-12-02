import { parse } from '@babel/parser';
import type { DiagnosticFinding, TextRange } from '../../types';
import type { RadarRuleInput } from './secrets';

interface AstLocation {
  start: { line: number; column: number };
  end: { line: number; column: number };
}

interface AstNode {
  type: string;
  loc?: AstLocation | null;
  [key: string]: unknown;
}

const NETWORK_CALLEE_NAMES = new Set([
  'fetch',
  'axios',
  'generateText',
  'streamText',
  'generateObject',
]);

const AI_SDK_OBJECT_NAMES = new Set(['openai', 'anthropic', 'axios', 'ai']);

function isAstNode(value: unknown): value is AstNode {
  return typeof value === 'object' && value !== null && 'type' in value;
}

function walkAst(node: unknown, visitor: (n: AstNode) => void): void {
  if (!isAstNode(node)) {
    return;
  }
  visitor(node);

  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') {
      continue;
    }
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        walkAst(item, visitor);
      }
    } else if (isAstNode(child)) {
      walkAst(child, visitor);
    }
  }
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

function getCalleeName(callee: unknown): string | null {
  if (!isAstNode(callee)) {
    return null;
  }
  if (callee.type === 'Identifier' && typeof callee.name === 'string') {
    return callee.name;
  }
  if (callee.type === 'MemberExpression') {
    const objName = getRootObjectName(callee.object);
    const prop = isAstNode(callee.property) ? callee.property : null;
    const propName = prop && typeof prop.name === 'string' ? prop.name : null;
    if (objName && propName) {
      return `${objName}.${propName}`;
    }
  }
  return null;
}

function getRootObjectName(node: unknown): string | null {
  if (!isAstNode(node)) {
    return null;
  }
  if (node.type === 'Identifier' && typeof node.name === 'string') {
    return node.name;
  }
  if (node.type === 'MemberExpression') {
    return getRootObjectName(node.object);
  }
  return null;
}

function containsNetworkOrAiCall(callbackNode: AstNode): boolean {
  let found = false;
  walkAst(callbackNode, (n) => {
    if (found || n.type !== 'CallExpression') {
      return;
    }
    const name = getCalleeName(n.callee);
    if (!name) {
      return;
    }
    if (NETWORK_CALLEE_NAMES.has(name)) {
      found = true;
      return;
    }
    const rootObj = name.split('.')[0] ?? '';
    if (AI_SDK_OBJECT_NAMES.has(rootObj)) {
      found = true;
    }
  });
  return found;
}

function extractDependencyNames(depsArrayNode: unknown): string[] {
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
    if (mutated) {
      return;
    }
    if (n.type === 'CallExpression' && isAstNode(n.callee) && n.callee.type === 'Identifier') {
      const calleeName = typeof n.callee.name === 'string' ? n.callee.name : '';
      const targetDep = setterToDep.get(calleeName);
      if (targetDep) {
        mutated = targetDep;
      }
    } else if (n.type === 'UpdateExpression' && isAstNode(n.argument)) {
      const argName = typeof n.argument.name === 'string' ? n.argument.name : '';
      if (depSet.has(argName)) {
        mutated = argName;
      }
    } else if (n.type === 'AssignmentExpression' && isAstNode(n.left)) {
      const leftName = typeof n.left.name === 'string' ? n.left.name : '';
      if (depSet.has(leftName)) {
        mutated = leftName;
      }
    }
  });

  return mutated;
}

/**
 * Detects network/AI SDK calls inside `useEffect` without a dependency array
 * or mutating one of their own dependencies (infinite cost loops).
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
    }) as unknown as AstNode;
  } catch {
    return [];
  }

  const lines = content.split(/\r?\n/);
  const findings: DiagnosticFinding[] = [];

  walkAst(ast, (node) => {
    if (node.type !== 'CallExpression') {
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

    if (args.length < 2) {
      findings.push({
        ruleId: 'cost-loops/missing-deps',
        severity: 'critical',
        range,
        riskSummary:
          'Risque : Cet appel réseau ou IA dans useEffect n’a pas de tableau de dépendances.',
        impactSummary:
          'Impact : Il s’exécute à chaque rendu React et peut provoquer une boucle infinie et exploser votre facture API.',
        fixContext: {
          filePath,
          snippet: snippetLine,
          ruleDescription: 'Appel réseau dans useEffect sans tableau de dépendances.',
          suggestedAction: 'Ajouter un tableau de dépendances explicite (ex. `[]` ou `[id]`).',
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
        riskSummary: `Risque : Ce useEffect déclenche un appel réseau tout en modifiant sa propre dépendance (\`${mutatedDep}\`).`,
        impactSummary:
          'Impact : Chaque réponse redéclenche l’effet en boucle continue et génère des appels API incontrôlés.',
        fixContext: {
          filePath,
          snippet: snippetLine,
          ruleDescription: `Mutation de la dépendance '${mutatedDep}' dans un useEffect contenant un appel réseau.`,
          suggestedAction: `Retirer '${mutatedDep}' des dépendances ou déplacer l'appel hors de cet effet.`,
        },
      });
    }
  });

  return findings;
}
