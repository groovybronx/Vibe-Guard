import { describe, expect, it } from 'vitest';
import { detectStacksFromEntries } from './stackRegistry';

describe('stackRegistry', () => {
  it('returns generic profile on empty or unrecognized workspace entries', () => {
    const empty = detectStacksFromEntries([]);
    expect(empty.primary.id).toBe('generic');
    expect(empty.all.map((s) => s.id)).toEqual(['generic']);
    expect(empty.isPolyglot).toBe(false);

    const docsOnly = detectStacksFromEntries(['README.md', 'PRD.md']);
    expect(docsOnly.primary.id).toBe('generic');
  });

  it('detects all 8 supported language stacks individually', () => {
    expect(detectStacksFromEntries(['package.json']).primary.id).toBe('node');
    expect(detectStacksFromEntries(['pyproject.toml']).primary.id).toBe('python');
    expect(detectStacksFromEntries(['requirements.txt']).primary.id).toBe('python');
    expect(detectStacksFromEntries(['go.mod']).primary.id).toBe('go');
    expect(detectStacksFromEntries(['Cargo.toml']).primary.id).toBe('rust');
    expect(detectStacksFromEntries(['composer.json']).primary.id).toBe('php');
    expect(detectStacksFromEntries(['pubspec.yaml']).primary.id).toBe('dart');
    expect(detectStacksFromEntries(['MyApp.csproj']).primary.id).toBe('dotnet');
    expect(detectStacksFromEntries(['MySolution.sln']).primary.id).toBe('dotnet');
    expect(detectStacksFromEntries(['pom.xml']).primary.id).toBe('java');
    expect(detectStacksFromEntries(['build.gradle.kts']).primary.id).toBe('java');
  });

  it('detects polyglot repositories with multiple stacks', () => {
    const nodePy = detectStacksFromEntries(['package.json', 'pyproject.toml', 'README.md']);
    expect(nodePy.isPolyglot).toBe(true);
    expect(nodePy.primary.id).toBe('node');
    expect(nodePy.all.map((s) => s.id)).toEqual(['node', 'python']);

    const nodeGo = detectStacksFromEntries(['package.json', 'go.mod']);
    expect(nodeGo.isPolyglot).toBe(true);
    expect(nodeGo.all.map((s) => s.id)).toEqual(['node', 'go']);
  });
});
