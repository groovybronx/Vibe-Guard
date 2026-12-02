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

const MUTATIVE_HTTP_METHODS = new Set(['post', 'put', 'delete', 'patch']);
const SENSITIVE_LOG_REGEX =
  /(?:token|password|passwd|secret|authorization|apikey|api_key|privatekey|private_key|cookie|jwt)/i;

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

function getPropertyKeyName(prop: AstNode): string | null {
  if (!isAstNode(prop.key)) {
    return null;
  }
  if (prop.key.type === 'Identifier' && typeof prop.key.name === 'string') {
    return prop.key.name;
  }
  if (prop.key.type === 'StringLiteral' && typeof prop.key.value === 'string') {
    return prop.key.value;
  }
  return null;
}

function isPermissiveCorsCall(node: AstNode): boolean {
  if (!isAstNode(node.callee) || node.callee.type !== 'Identifier' || node.callee.name !== 'cors') {
    return false;
  }
  const args = Array.isArray(node.arguments) ? node.arguments : [];
  const firstArg = args[0];
  if (!isAstNode(firstArg) || firstArg.type !== 'ObjectExpression') {
    return false;
  }

  const properties = Array.isArray(firstArg.properties) ? firstArg.properties : [];
  let hasWildcardOrigin = false;
  let hasCredentialsTrue = false;

  for (const prop of properties) {
    if (!isAstNode(prop) || prop.type !== 'ObjectProperty') {
      continue;
    }
    const keyName = getPropertyKeyName(prop);
    const val = isAstNode(prop.value) ? prop.value : null;
    if (keyName === 'origin' && val?.type === 'StringLiteral' && val.value === '*') {
      hasWildcardOrigin = true;
    }
    if (keyName === 'credentials' && val?.type === 'BooleanLiteral' && val.value === true) {
      hasCredentialsTrue = true;
    }
  }

  return hasWildcardOrigin && hasCredentialsTrue;
}

const AUTH_FUNCTION_NAMES = new Set([
  'getSession',
  'getServerSession',
  'requireAuth',
  'authenticate',
  'verifyToken',
  'auth',
  'checkAuth',
]);

function isConsoleCall(node: AstNode): boolean {
  if (node.type !== 'CallExpression' || !isAstNode(node.callee)) {
    return false;
  }
  if (node.callee.type !== 'MemberExpression' || !isAstNode(node.callee.object)) {
    return false;
  }
  return node.callee.object.type === 'Identifier' && node.callee.object.name === 'console';
}

function containsAuthCheckInSubtree(handlerNode: AstNode, sourceLines: readonly string[]): boolean {
  let found = false;

  const inspect = (n: unknown): void => {
    if (found || !isAstNode(n)) {
      return;
    }
    if (isConsoleCall(n)) {
      return;
    }
    if (n.type === 'CallExpression' && isAstNode(n.callee)) {
      const calleeName =
        n.callee.type === 'Identifier' && typeof n.callee.name === 'string'
          ? n.callee.name
          : n.callee.type === 'MemberExpression' &&
              isAstNode(n.callee.property) &&
              typeof n.callee.property.name === 'string'
            ? n.callee.property.name
            : '';
      if (AUTH_FUNCTION_NAMES.has(calleeName)) {
        found = true;
        return;
      }
    }
    if (n.type === 'IfStatement' && isAstNode(n.test)) {
      const testRange = toTextRange(n.test.loc);
      const testSlice = sourceLines.slice(testRange.start.line, testRange.end.line + 1).join('\n');
      if (/(?:authorization|session|user|auth|token)/i.test(testSlice)) {
        found = true;
        return;
      }
    }

    for (const key of Object.keys(n)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') {
        continue;
      }
      const child = n[key];
      if (Array.isArray(child)) {
        for (const item of child) {
          inspect(item);
        }
      } else if (isAstNode(child)) {
        inspect(child);
      }
    }
  };

  inspect(handlerNode);
  return found;
}

function containsSensitiveLogArg(arg: unknown): boolean {
  let found = false;
  walkAst(arg, (n) => {
    if (found) {
      return;
    }
    if (n.type === 'Identifier' && typeof n.name === 'string' && SENSITIVE_LOG_REGEX.test(n.name)) {
      found = true;
      return;
    }
    if (
      n.type === 'MemberExpression' &&
      isAstNode(n.property) &&
      typeof n.property.name === 'string'
    ) {
      if (SENSITIVE_LOG_REGEX.test(n.property.name)) {
        found = true;
        return;
      }
      if (
        n.property.name === 'headers' &&
        isAstNode(n.object) &&
        n.object.type === 'Identifier' &&
        n.object.name === 'req'
      ) {
        found = true;
      }
    }
  });
  return found;
}

/**
 * Detects backend security and production hygiene issues:
 * - Permissive CORS (`origin: "*"`) with `credentials: true`
 * - Mutative Express/Router routes (`POST`, `PUT`, `DELETE`, `PATCH`) without auth middleware
 * - `console.log` exposing sensitive fields (`token`, `password`, `authorization`, `req.headers`)
 */
export function checkSecurity({ filePath, content }: RadarRuleInput): DiagnosticFinding[] {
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

    if (isPermissiveCorsCall(node)) {
      const range = toTextRange(node.loc);
      findings.push({
        ruleId: 'security/permissive-cors',
        severity: 'critical',
        range,
        riskSummary:
          'Risque : La configuration CORS autorise toutes les origines (`*`) avec `credentials: true`.',
        impactSummary:
          'Impact : Un site malveillant tiers peut effectuer des requêtes authentifiées au nom de vos utilisateurs.',
        fixContext: {
          filePath,
          snippet: lines[range.start.line]?.trim() ?? 'cors({ origin: "*", credentials: true })',
          ruleDescription: 'CORS ouvert (*) combiné à credentials: true.',
          suggestedAction:
            'Restreindre `origin` à une liste explicite ou à `process.env.ALLOWED_ORIGIN`.',
        },
      });
      return;
    }

    if (isAstNode(node.callee) && node.callee.type === 'MemberExpression') {
      const obj = isAstNode(node.callee.object) ? node.callee.object : null;
      const prop = isAstNode(node.callee.property) ? node.callee.property : null;
      const objName =
        obj && obj.type === 'Identifier' && typeof obj.name === 'string' ? obj.name : '';
      const propName =
        prop && prop.type === 'Identifier' && typeof prop.name === 'string' ? prop.name : '';

      // 1. Mutative route without middleware
      if (
        (objName === 'app' || objName === 'router') &&
        MUTATIVE_HTTP_METHODS.has(propName.toLowerCase())
      ) {
        const args = Array.isArray(node.arguments) ? node.arguments : [];
        const hasMiddleware = args.length >= 3;
        const handler = args[1];
        if (!hasMiddleware && isAstNode(handler) && !containsAuthCheckInSubtree(handler, lines)) {
          const range = toTextRange(node.loc);
          findings.push({
            ruleId: 'security/unprotected-mutative-route',
            severity: 'critical',
            range,
            riskSummary: `Risque : La route \`${propName.toUpperCase()}\` n’a aucun middleware ou contrôle d’authentification détecté.`,
            impactSummary:
              'Impact : N’importe quel visiteur anonyme peut modifier ou supprimer des données sur votre serveur.',
            fixContext: {
              filePath,
              snippet: lines[range.start.line]?.trim() ?? `${objName}.${propName}(...)`,
              ruleDescription: `Route mutative ${propName.toUpperCase()} sans vérification d'authentification.`,
              suggestedAction: 'Ajouter un middleware d’authentification avant le handler.',
            },
          });
        }
      }

      // 2. console.* logging sensitive data
      if (objName === 'console' && ['log', 'info', 'warn', 'error', 'debug'].includes(propName)) {
        const args = Array.isArray(node.arguments) ? node.arguments : [];
        if (args.some((arg) => containsSensitiveLogArg(arg))) {
          const range = toTextRange(node.loc);
          findings.push({
            ruleId: 'security/sensitive-console-log',
            severity: 'warning',
            range,
            riskSummary:
              'Risque : Un appel `console` journalise des données sensibles (mot de passe, token ou en-têtes).',
            impactSummary:
              'Impact : Ces secrets peuvent fuiter dans vos logs serveur ou la console navigateur en production.',
            fixContext: {
              filePath,
              snippet: lines[range.start.line]?.trim() ?? `console.${propName}(...)`,
              ruleDescription: 'Journalisation de données sensibles dans console.*',
              suggestedAction: 'Supprimer ce log ou masquer les champs sensibles avant affichage.',
            },
          });
        }
      }
    }
  });

  return findings;
}
