/**
 * Node-only: type-checks generated test code in memory with the TypeScript
 * compiler API against the installed `@playwright/test` types (TESTGEN-003).
 * Kept out of `index.ts` so the rest of the package runs anywhere.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { TypecheckResult } from './selfcheck.ts';

const VIRTUAL_NAME = '__yomorai_candidate__.spec.ts';
const sourceCache = new Map<string, ts.SourceFile>();
let previous: ts.Program | undefined;

const AMBIENT_NAME = '__yomorai_ambient__.d.ts';
/** Used only when `@types/node` is not installed: the one Node global the generated code reads. */
const AMBIENT = 'declare const process: { env: Record<string, string | undefined> };\n';

/** The nearest directory, from this file upwards, whose `node_modules` holds `@playwright/test`. */
function projectRoot(resolveFrom?: string): string {
  let dir = resolveFrom ?? dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, 'node_modules', '@playwright', 'test', 'package.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error('no node_modules/@playwright/test above ' + (resolveFrom ?? 'this package'));
    dir = parent;
  }
}

export interface TypecheckOptions {
  /** Directory to start looking for `node_modules/@playwright/test` from, walking upwards. Default: this package. */
  resolveFrom?: string;
}

/** Compile `code` as a strict TypeScript module. Nothing is written to disk and nothing is executed. */
export function typecheckCandidate(code: string, opts: TypecheckOptions = {}): TypecheckResult {
  let root: string;
  try {
    root = projectRoot(opts.resolveFrom);
  } catch (error) {
    return { ok: false, errors: ['@playwright/test could not be found: ' + (error instanceof Error ? error.message : String(error))] };
  }
  const fileName = join(root, VIRTUAL_NAME);
  const ambientName = join(root, AMBIENT_NAME);
  const nodeTypes = existsSync(join(root, 'node_modules', '@types', 'node', 'package.json'));
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    types: nodeTypes ? ['node'] : [],
    typeRoots: [join(root, 'node_modules', '@types')],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    isolatedModules: true,
  };
  const host = ts.createCompilerHost(options, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getCurrentDirectory = () => root;
  host.fileExists = (name) => name === fileName || name === ambientName || fileExists(name);
  host.readFile = (name) => (name === fileName ? code : name === ambientName ? AMBIENT : readFile(name));
  host.getSourceFile = (name, languageVersion, onError, shouldCreate) => {
    if (name === fileName) return ts.createSourceFile(name, code, languageVersion, true, ts.ScriptKind.TS);
    if (name === ambientName) return ts.createSourceFile(name, AMBIENT, languageVersion, true, ts.ScriptKind.TS);
    const cached = sourceCache.get(name);
    if (cached) return cached;
    const file = getSourceFile(name, languageVersion, onError, shouldCreate);
    if (file) sourceCache.set(name, file);
    return file;
  };
  host.writeFile = () => {};

  const program = ts.createProgram({ rootNames: nodeTypes ? [fileName] : [fileName, ambientName], options, host, ...(previous ? { oldProgram: previous } : {}) });
  previous = program;
  const source = program.getSourceFile(fileName);
  const diagnostics = [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...(source ? [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)] : []),
  ].filter((d) => d.category === ts.DiagnosticCategory.Error);
  const errors = diagnostics.slice(0, 20).map((d) => {
    const message = ts.flattenDiagnosticMessageText(d.messageText, ' ');
    if (d.file && d.start !== undefined) {
      const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
      return `${line + 1}:${character + 1} TS${d.code} ${message}`;
    }
    return `TS${d.code} ${message}`;
  });
  if (!source) errors.push('the candidate source could not be loaded');
  return { ok: errors.length === 0, errors };
}
