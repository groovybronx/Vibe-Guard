export interface ShellToken {
  value: string;
  hasUnquotedGlob: boolean;
}

/**
 * Splits a shell command line into top-level command segments on `&&`, `||`, `;`, `|`,
 * newlines, and lone background `&` operators outside quotes and redirections (`>&`, `<&`, `&>`).
 */
export function splitShellSegments(commandLine: string): string[] {
  const segments: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  const flush = (): void => {
    if (current.trim().length > 0) segments.push(current);
    current = '';
  };

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i] ?? '';
    const prev = i > 0 ? (commandLine[i - 1] ?? '') : '';
    const next = commandLine[i + 1] ?? '';

    if (quote !== null) {
      if (quote === '"' && ch === '\\' && i + 1 < commandLine.length) {
        current += ch + next;
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }

    if (ch === '\\' && i + 1 < commandLine.length) {
      current += ch + next;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }

    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flush();
      i += 1;
      continue;
    }

    if (ch === '&' && prev !== '>' && prev !== '<' && next !== '>') {
      flush();
      continue;
    }

    if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r') {
      flush();
      continue;
    }

    current += ch;
  }

  flush();
  return segments;
}

/**
 * Tokenizes a single shell segment while tracking whether each token contains
 * unquoted glob metacharacters (`*`, `?`, `[`).
 */
export function tokenizeShellSegment(segment: string): ShellToken[] {
  const tokens: ShellToken[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let hasToken = false;
  let hasUnquotedGlob = false;

  const pushToken = (): void => {
    if (hasToken) {
      tokens.push({ value: current, hasUnquotedGlob });
      current = '';
      hasToken = false;
      hasUnquotedGlob = false;
    }
  };

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? '';
    if (quote !== null) {
      if (quote === '"' && ch === '\\' && i + 1 < segment.length) {
        current += segment[i + 1] ?? '';
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }

    if (ch === '\\' && i + 1 < segment.length) {
      current += segment[i + 1] ?? '';
      i += 1;
      hasToken = true;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      pushToken();
      continue;
    }

    if (ch === '*' || ch === '?' || ch === '[') {
      hasUnquotedGlob = true;
    }
    current += ch;
    hasToken = true;
  }

  pushToken();
  return tokens;
}

/**
 * Extracts `$(...)` and backtick command substitutions outside single-quoted literals.
 */
export function extractCommandSubstitutions(commandLine: string): string[] {
  const nested: string[] = [];
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i] ?? '';
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === '\\' && i + 1 < commandLine.length) {
      i += 1;
      continue;
    }
    if (ch === '"') {
      quote = quote === '"' ? null : '"';
      continue;
    }
    if (quote === null && ch === "'") {
      quote = "'";
      continue;
    }
    if (ch === '$' && commandLine[i + 1] === '(') {
      let depth = 1;
      let j = i + 2;
      while (j < commandLine.length && depth > 0) {
        const inner = commandLine[j] ?? '';
        if (inner === '\\' && j + 1 < commandLine.length) {
          j += 2;
          continue;
        }
        if (inner === '(') depth += 1;
        else if (inner === ')') depth -= 1;
        j += 1;
      }
      if (depth === 0) nested.push(commandLine.slice(i + 2, j - 1));
      i = j - 1;
      continue;
    }
    if (ch === '`') {
      const endIdx = commandLine.indexOf('`', i + 1);
      if (endIdx !== -1) {
        nested.push(commandLine.slice(i + 1, endIdx));
        i = endIdx;
      }
    }
  }

  return nested;
}
