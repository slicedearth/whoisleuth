import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { types as utilTypes } from 'node:util';

import ts from 'typescript';
import { moduleForwardingSpecifier } from './module-forwarding.mts';

import { decodeBoundedUtf8, readBoundedRegularFileWithin } from '../lib/bounded-file.mts';
import { parseBoundedJsonObject } from '../packages/analysis/bounded-json.mts';
import type { SchemaLifecycleRegistry, SchemaLifecycleShape } from '../packages/contracts/schema-lifecycle.mts';
import {
  CASE_CONTRACT_OWNER,
  CASE_DOMAIN_COMPATIBILITY_FACADES,
  CASE_DOMAIN_RUNTIME_ADAPTERS,
  CASE_PORTABILITY_BOUND_CONSTANTS,
  CASE_PORTABILITY_IDENTITY_CONSTANTS,
} from '../packages/contracts/case-portability.mts';
import {
  WORKSPACE_CONTRACT_OWNER,
  WORKSPACE_DOMAIN_COMPATIBILITY_FACADES,
  WORKSPACE_PORTABILITY_BOUND_CONSTANTS,
  WORKSPACE_PORTABILITY_IDENTITY_CONSTANTS,
} from '../packages/contracts/workspace-portability.mts';
import {
  boundedSafeRelativePath,
  compareCodeUnits as ordinalCompare,
  pathIsWithin,
} from './maintainer-tool-helpers.mts';
import {
  MAX_SCHEMA_SOURCE_BINDINGS,
  MAX_SCHEMA_SOURCE_AST_DEPTH,
  MAX_SCHEMA_SOURCE_AST_NODES,
  MAX_SCHEMA_SOURCE_FILE_BYTES,
  MAX_SCHEMA_SOURCE_DIRECTORY_ENTRIES,
  MAX_SCHEMA_SOURCE_TOTAL_BYTES,
  type SchemaSourceDiscovery,
} from './schema-source-coverage.mts';

const SCHEMA_LIFECYCLE_REGISTRY_FILE = 'packages/contracts/schema-lifecycle-registry.mts';
const SCHEMA_LIFECYCLE_MODULE_FILE = 'packages/contracts/schema-lifecycle.mts';
export const MAX_SCHEMA_LIFECYCLE_FIXTURE_BYTES = 64 * 1024 * 1024;
const MAX_SCHEMA_LIFECYCLE_HOOK_MODULES = 128;
const MAX_SCHEMA_LIFECYCLE_STATIC_STRING_LENGTH = 256;
const MAX_SCHEMA_LIFECYCLE_STATIC_STRING_PARTS = 32;
const MAX_SCHEMA_LIFECYCLE_MATRIX_BYTES = 512 * 1024;
const LIFECYCLE_CODE_EXTENSIONS = new Set([
  '.cjs', '.cts', '.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx',
]);

type LifecycleSource = Readonly<{ file: string; source: string }>;

export type SchemaLifecycleSourceBinding = Readonly<{
  owner: string;
  exportName: string;
  line: number;
}>;

export type SchemaLifecycleSourceBindings = Readonly<{
  definitions: readonly SchemaLifecycleSourceBinding[];
  registryEntries: readonly SchemaLifecycleSourceBinding[];
}>;

type PendingRegistryReference = Readonly<{
  file: string;
  imported: string;
  specifier: string;
  line: number;
}>;

function validateSourceAstBounds(sourceFile: ts.SourceFile, file: string): void {
  const pending: Array<Readonly<{ node: ts.Node; depth: number }>> = [{ node: sourceFile, depth: 1 }];
  let nodes = 0;
  while (pending.length) {
    const current = pending.pop()!;
    nodes += 1;
    if (nodes > MAX_SCHEMA_SOURCE_AST_NODES) {
      throw new TypeError(`Schema lifecycle source ${file} exceeds its AST node ceiling.`);
    }
    if (current.depth > MAX_SCHEMA_SOURCE_AST_DEPTH) {
      throw new TypeError(`Schema lifecycle source ${file} exceeds its AST depth ceiling.`);
    }
    ts.forEachChild(current.node, (child) => {
      pending.push({ node: child, depth: current.depth + 1 });
    });
  }
}

function snapshotLifecycleSources(value: unknown): readonly LifecycleSource[] {
  if (utilTypes.isProxy(value)
    || !Array.isArray(value)
    || Object.getPrototypeOf(value) !== Array.prototype
    || Object.prototype.hasOwnProperty.call(value, Symbol.iterator)) {
    throw new TypeError('Schema lifecycle sources must use a bounded ordinary source list.');
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const length = lengthDescriptor && 'value' in lengthDescriptor ? lengthDescriptor.value : null;
  if (!Number.isSafeInteger(length) || Number(length) < 1 || Number(length) > MAX_SCHEMA_SOURCE_DIRECTORY_ENTRIES) {
    throw new TypeError('Schema lifecycle sources must use a bounded ordinary source list.');
  }
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== Number(length) + 1
    || ownKeys.at(-1) !== 'length'
    || ownKeys.slice(0, -1).some((key, index) => key !== String(index))) {
    throw new TypeError('Schema lifecycle sources must use a dense ordinary source list.');
  }
  const sources: LifecycleSource[] = [];
  const files = new Set<string>();
  let totalBytes = 0;
  for (let index = 0; index < Number(length); index += 1) {
    const entry = Object.getOwnPropertyDescriptor(value, String(index));
    if (!entry || !entry.enumerable || !('value' in entry)) {
      throw new TypeError('Schema lifecycle sources must contain ordinary enumerable data entries.');
    }
    const item = entry.value;
    if (utilTypes.isProxy(item)
      || !item || typeof item !== 'object' || Array.isArray(item)) {
      throw new TypeError(`Schema lifecycle source ${index} must be an ordinary source record.`);
    }
    const prototype = Object.getPrototypeOf(item);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`Schema lifecycle source ${index} must be an ordinary source record.`);
    }
    const itemKeys = Reflect.ownKeys(item);
    if (itemKeys.length !== 2 || !itemKeys.includes('file') || !itemKeys.includes('source')) {
      throw new TypeError(`Schema lifecycle source ${index} must use its exact fields.`);
    }
    const fileDescriptor = Object.getOwnPropertyDescriptor(item, 'file');
    const sourceDescriptor = Object.getOwnPropertyDescriptor(item, 'source');
    if (!fileDescriptor?.enumerable || !('value' in fileDescriptor)
      || !sourceDescriptor?.enumerable || !('value' in sourceDescriptor)
      || typeof fileDescriptor.value !== 'string'
      || typeof sourceDescriptor.value !== 'string') {
      throw new TypeError(`Schema lifecycle source ${index} must use ordinary string fields.`);
    }
    const file = fileDescriptor.value;
    const source = sourceDescriptor.value;
    if (!file
      || file.length > 200
      || file.includes('\\')
      || path.posix.isAbsolute(file)
      || path.posix.normalize(file) !== file
      || file === '..'
      || file.startsWith('../')
      || files.has(file)) {
      throw new TypeError(`Schema lifecycle source ${index} must use a unique repository-relative path.`);
    }
    if (source.length > MAX_SCHEMA_SOURCE_FILE_BYTES) {
      throw new TypeError(`Schema lifecycle source ${file} exceeds its source byte ceiling.`);
    }
    const sourceBytes = Buffer.byteLength(source, 'utf8');
    if (sourceBytes > MAX_SCHEMA_SOURCE_FILE_BYTES) {
      throw new TypeError(`Schema lifecycle source ${file} exceeds its source byte ceiling.`);
    }
    totalBytes += sourceBytes;
    if (totalBytes > MAX_SCHEMA_SOURCE_TOTAL_BYTES) {
      throw new TypeError('Schema lifecycle sources exceed their aggregate byte ceiling.');
    }
    files.add(file);
    sources.push(Object.freeze({ file, source }));
  }
  return Object.freeze(sources);
}

function unwrapExpression(value: ts.Expression): ts.Expression {
  let current = value;
  while (ts.isParenthesizedExpression(current)
    || ts.isAsExpression(current)
    || ts.isSatisfiesExpression(current)
    || ts.isNonNullExpression(current)) {
    current = current.expression;
  }
  return current;
}

function resolveStaticString(
  value: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
  visited: ReadonlySet<string> = new Set(),
  remainingParts = MAX_SCHEMA_LIFECYCLE_STATIC_STRING_PARTS,
): string | null {
  if (remainingParts < 1) return null;
  const current = unwrapExpression(value);
  if (ts.isStringLiteral(current) || ts.isNoSubstitutionTemplateLiteral(current)) {
    return current.text.length <= MAX_SCHEMA_LIFECYCLE_STATIC_STRING_LENGTH ? current.text : null;
  }
  if (ts.isIdentifier(current)) {
    if (visited.has(current.text)) return null;
    const initializer = bindings.get(current.text);
    if (!initializer) return null;
    return resolveStaticString(
      initializer,
      bindings,
      new Set([...visited, current.text]),
      remainingParts - 1,
    );
  }
  if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = resolveStaticString(current.left, bindings, visited, remainingParts - 1);
    const right = resolveStaticString(current.right, bindings, visited, remainingParts - 1);
    if (left === null || right === null || left.length + right.length > MAX_SCHEMA_LIFECYCLE_STATIC_STRING_LENGTH) {
      return null;
    }
    return left + right;
  }
  if (ts.isTemplateExpression(current)) {
    let result = current.head.text;
    let parts = remainingParts - 1;
    for (const span of current.templateSpans) {
      const expression = resolveStaticString(span.expression, bindings, visited, parts);
      if (expression === null) return null;
      result += expression + span.literal.text;
      parts -= 1;
      if (parts < 0 || result.length > MAX_SCHEMA_LIFECYCLE_STATIC_STRING_LENGTH) return null;
    }
    return result;
  }
  return null;
}

function hasExportModifier(statement: ts.VariableStatement): boolean {
  return statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;
}

function scriptKind(file: string): ts.ScriptKind {
  const extension = path.posix.extname(file).toLowerCase();
  if (extension === '.tsx') return ts.ScriptKind.TSX;
  if (extension === '.jsx') return ts.ScriptKind.JSX;
  if (extension === '.js' || extension === '.mjs' || extension === '.cjs') return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function resolveSourceModule(sourceFile: string, specifier: string, files: ReadonlySet<string>): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(sourceFile), specifier));
  if (base === '..' || base.startsWith('../') || path.posix.isAbsolute(base)) return null;
  const extension = path.posix.extname(base).toLowerCase();
  const candidates = [base];
  if (!extension) {
    for (const candidateExtension of ['.mts', '.ts', '.cts', '.mjs', '.js', '.cjs', '.tsx', '.jsx']) {
      candidates.push(`${base}${candidateExtension}`, `${base}/index${candidateExtension}`);
    }
  } else if (extension === '.js' || extension === '.mjs' || extension === '.cjs') {
    const stem = base.slice(0, -extension.length);
    candidates.push(`${stem}.ts`, `${stem}.mts`, `${stem}.cts`, `${stem}.tsx`);
  }
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

function parseLifecycleSource(
  item: LifecycleSource,
  sourceFiles: ReadonlySet<string>,
): Readonly<{
  definitions: readonly SchemaLifecycleSourceBinding[];
  registryReferences: readonly PendingRegistryReference[];
  registryDeclarations: number;
}> {
  const sourceFile = ts.createSourceFile(item.file, item.source, ts.ScriptTarget.Latest, true, scriptKind(item.file));
  const diagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  if (diagnostics.length) throw new TypeError(`Schema lifecycle source ${item.file} must contain valid source syntax.`);
  validateSourceAstBounds(sourceFile, item.file);
  const familyFactories = new Set<string>();
  const registryFactories = new Set<string>();
  const nonCanonicalFamilyFactories = new Set<string>();
  const nonCanonicalRegistryFactories = new Set<string>();
  const importedBindings = new Map<string, Readonly<{ imported: string; specifier: string; line: number }>>();
  const staticStringBindings = new Map<string, ts.Expression>();
  const lineFor = (position: number) => sourceFile.getLineAndCharacterOfPosition(position).line + 1;
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)
      || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer) {
        staticStringBindings.set(declaration.name.text, declaration.initializer);
      }
    }
  }
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)
      || !ts.isStringLiteral(statement.moduleSpecifier)
      || !statement.importClause) continue;
    const importedModule = resolveSourceModule(item.file, statement.moduleSpecifier.text, sourceFiles);
    if (importedModule === SCHEMA_LIFECYCLE_MODULE_FILE
      && (statement.importClause.name
        || (statement.importClause.namedBindings
          && ts.isNamespaceImport(statement.importClause.namedBindings)))) {
      throw new TypeError('Schema lifecycle factories must use direct named imports from the canonical module.');
    }
    if (!statement.importClause.namedBindings
      || !ts.isNamedImports(statement.importClause.namedBindings)) continue;
    for (const element of statement.importClause.namedBindings.elements) {
      const imported = element.propertyName?.text ?? element.name.text;
      const binding = Object.freeze({
        imported,
        specifier: statement.moduleSpecifier.text,
        line: lineFor(element.getStart(sourceFile)),
      });
      importedBindings.set(element.name.text, binding);
      if (imported === 'defineSchemaLifecycleFamily') {
        (importedModule === SCHEMA_LIFECYCLE_MODULE_FILE
          ? familyFactories
          : nonCanonicalFamilyFactories).add(element.name.text);
      }
      if (imported === 'defineSchemaLifecycleRegistry') {
        (importedModule === SCHEMA_LIFECYCLE_MODULE_FILE
          ? registryFactories
          : nonCanonicalRegistryFactories).add(element.name.text);
      }
    }
  }

  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement)
      || !statement.moduleSpecifier
      || !ts.isStringLiteral(statement.moduleSpecifier)
      || resolveSourceModule(item.file, statement.moduleSpecifier.text, sourceFiles) !== SCHEMA_LIFECYCLE_MODULE_FILE) continue;
    if (!statement.exportClause || ts.isNamespaceExport(statement.exportClause)) {
      throw new TypeError('Schema lifecycle factories must not be re-exported.');
    }
    if (ts.isNamedExports(statement.exportClause) && statement.exportClause.elements.some((element) => {
      const exported = element.propertyName?.text ?? element.name.text;
      return exported === 'defineSchemaLifecycleFamily' || exported === 'defineSchemaLifecycleRegistry';
    })) {
      throw new TypeError('Schema lifecycle factories must not be re-exported.');
    }
  }

  const definitions: SchemaLifecycleSourceBinding[] = [];
  const registryReferences: PendingRegistryReference[] = [];
  let registryDeclarations = 0;
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement) || !hasExportModifier(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
      const initializer = unwrapExpression(declaration.initializer);
      if (!ts.isCallExpression(initializer)) continue;
      const callee = unwrapExpression(initializer.expression);
      if (!ts.isIdentifier(callee)) continue;
      if (nonCanonicalFamilyFactories.has(callee.text)
        || nonCanonicalRegistryFactories.has(callee.text)) {
        throw new TypeError('Schema lifecycle factories must be imported from the canonical lifecycle module.');
      }
      if (familyFactories.has(callee.text)) {
        if (!(statement.declarationList.flags & ts.NodeFlags.Const)) {
          throw new TypeError('Schema lifecycle families must use exported const declarations.');
        }
        definitions.push(Object.freeze({
          owner: item.file,
          exportName: declaration.name.text,
          line: lineFor(declaration.getStart(sourceFile)),
        }));
        continue;
      }
      if (!registryFactories.has(callee.text)
        || declaration.name.text !== 'SCHEMA_LIFECYCLE_REGISTRY'
        || initializer.arguments.length !== 1) continue;
      if (!(statement.declarationList.flags & ts.NodeFlags.Const)) {
        throw new TypeError('Schema lifecycle registry must use an exported const declaration.');
      }
      registryDeclarations += 1;
      const registryArray = unwrapExpression(initializer.arguments[0]!);
      if (!ts.isArrayLiteralExpression(registryArray)) {
        throw new TypeError('Schema lifecycle registry must use one static family array.');
      }
      for (const element of registryArray.elements) {
        const reference = unwrapExpression(element as ts.Expression);
        if (!ts.isIdentifier(reference)) {
          throw new TypeError('Schema lifecycle registry entries must be statically imported identifiers.');
        }
        const imported = importedBindings.get(reference.text);
        if (!imported
          || resolveSourceModule(item.file, imported.specifier, sourceFiles) === SCHEMA_LIFECYCLE_MODULE_FILE) {
          throw new TypeError(`Schema lifecycle registry entry is not a statically imported family: ${reference.text}.`);
        }
        registryReferences.push(Object.freeze({
          file: item.file,
          imported: imported.imported,
          specifier: imported.specifier,
          line: lineFor(reference.getStart(sourceFile)),
        }));
      }
    }
  }
  let familyFactoryCalls = 0;
  let registryFactoryCalls = 0;
  let familyFactoryUses = 0;
  let registryFactoryUses = 0;
  const visitFactoryCalls = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length === 1
      && ts.isExpression(node.arguments[0]!)) {
      const specifier = resolveStaticString(node.arguments[0]!, staticStringBindings);
      if (specifier !== null
        && resolveSourceModule(item.file, specifier, sourceFiles) === SCHEMA_LIFECYCLE_MODULE_FILE) {
        throw new TypeError('Schema lifecycle factories must not be loaded dynamically.');
      }
    }
    const memberName = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isElementAccessExpression(node) && node.argumentExpression
        ? resolveStaticString(node.argumentExpression, staticStringBindings)
        : null;
    if (memberName === 'defineSchemaLifecycleFamily'
      || memberName === 'defineSchemaLifecycleRegistry') {
      throw new TypeError('Schema lifecycle factories must use direct named imports.');
    }
    if (ts.isIdentifier(node)) {
      if (nonCanonicalFamilyFactories.has(node.text)
        || nonCanonicalRegistryFactories.has(node.text)) {
        throw new TypeError('Schema lifecycle factories must be imported from the canonical lifecycle module.');
      }
      if (familyFactories.has(node.text)) familyFactoryUses += 1;
      if (registryFactories.has(node.text)) registryFactoryUses += 1;
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee)) {
        if (nonCanonicalFamilyFactories.has(callee.text)
          || nonCanonicalRegistryFactories.has(callee.text)) {
          throw new TypeError('Schema lifecycle factories must be imported from the canonical lifecycle module.');
        }
        if (familyFactories.has(callee.text)) familyFactoryCalls += 1;
        if (registryFactories.has(callee.text)) registryFactoryCalls += 1;
      }
    }
    ts.forEachChild(node, visitFactoryCalls);
  };
  visitFactoryCalls(sourceFile);
  if (familyFactoryUses !== familyFactoryCalls || familyFactoryCalls !== definitions.length) {
    throw new TypeError('Schema lifecycle family factories must define direct exported constants.');
  }
  if (registryFactoryUses !== registryFactoryCalls || registryFactoryCalls !== registryDeclarations) {
    throw new TypeError('Schema lifecycle registry factories must define the canonical static registry.');
  }

  if (definitions.length > MAX_SCHEMA_SOURCE_BINDINGS || registryReferences.length > MAX_SCHEMA_SOURCE_BINDINGS) {
    throw new TypeError('Schema lifecycle source exceeds the bounded binding ceiling.');
  }
  for (const reference of registryReferences) {
    if (!resolveSourceModule(reference.file, reference.specifier, sourceFiles)) {
      throw new TypeError(`Schema lifecycle registry import cannot be resolved: ${reference.specifier}.`);
    }
  }
  return Object.freeze({
    definitions: Object.freeze(definitions),
    registryReferences: Object.freeze(registryReferences),
    registryDeclarations,
  });
}

export function discoverSchemaLifecycleSourceBindings(
  sources: readonly LifecycleSource[],
  registryFile = SCHEMA_LIFECYCLE_REGISTRY_FILE,
): SchemaLifecycleSourceBindings {
  const sourceSnapshot = snapshotLifecycleSources(sources);
  const sourceFiles = new Set(sourceSnapshot.map((item) => item.file));
  const definitions: SchemaLifecycleSourceBinding[] = [];
  const registryEntries: SchemaLifecycleSourceBinding[] = [];
  let registryDeclarations = 0;
  for (const item of sourceSnapshot) {
    if (!LIFECYCLE_CODE_EXTENSIONS.has(path.posix.extname(item.file).toLowerCase())) {
      if (item.source.includes('schema-lifecycle')
        || item.source.includes('defineSchemaLifecycle')
        || /defineSchemaLifecycle\\u[0-9a-f]{4}/iu.test(item.source)) {
        throw new TypeError(`Schema lifecycle factories are not allowed in non-code source ${item.file}.`);
      }
      continue;
    }
    const parsed = parseLifecycleSource(item, sourceFiles);
    definitions.push(...parsed.definitions);
    if (definitions.length > MAX_SCHEMA_SOURCE_BINDINGS) {
      throw new TypeError('Schema lifecycle sources exceed the bounded definition ceiling.');
    }
    if (parsed.registryDeclarations) {
      if (item.file !== registryFile) {
        throw new TypeError(`Schema lifecycle registry must be declared in ${registryFile}.`);
      }
      registryDeclarations += parsed.registryDeclarations;
      for (const reference of parsed.registryReferences) {
        const owner = resolveSourceModule(reference.file, reference.specifier, sourceFiles);
        if (!owner) throw new TypeError(`Schema lifecycle registry import cannot be resolved: ${reference.specifier}.`);
        registryEntries.push(Object.freeze({ owner, exportName: reference.imported, line: reference.line }));
        if (registryEntries.length > MAX_SCHEMA_SOURCE_BINDINGS) {
          throw new TypeError('Schema lifecycle registry exceeds the bounded entry ceiling.');
        }
      }
    }
  }
  if (registryDeclarations !== 1) {
    throw new TypeError('Schema lifecycle source coverage requires one canonical registry declaration.');
  }
  return Object.freeze({
    definitions: Object.freeze(definitions),
    registryEntries: Object.freeze(registryEntries),
  });
}

function bindingKey(value: SchemaLifecycleSourceBinding): string {
  return `${value.owner}\0${value.exportName}`;
}

export function validateSchemaLifecycleDefinitionCoverage(bindings: SchemaLifecycleSourceBindings): void {
  const definitions = new Map<string, SchemaLifecycleSourceBinding>();
  for (const definition of bindings.definitions) {
    const key = bindingKey(definition);
    if (definitions.has(key)) throw new TypeError(`Schema lifecycle definition is duplicated: ${definition.owner}#${definition.exportName}.`);
    definitions.set(key, definition);
  }
  const registryEntries = new Set<string>();
  for (const entry of bindings.registryEntries) {
    const key = bindingKey(entry);
    if (registryEntries.has(key)) throw new TypeError(`Schema lifecycle registry entry is duplicated: ${entry.owner}#${entry.exportName}.`);
    registryEntries.add(key);
    if (!definitions.has(key)) {
      throw new TypeError(`Schema lifecycle registry entry has no canonical definition: ${entry.owner}#${entry.exportName}.`);
    }
  }
  for (const [key, definition] of definitions) {
    if (!registryEntries.has(key)) {
      throw new TypeError(`Schema lifecycle definition is not registered: ${definition.owner}#${definition.exportName}.`);
    }
  }
}

async function repositoryLifecycleBindings(discovery: SchemaSourceDiscovery): Promise<SchemaLifecycleSourceBindings> {
  const sources: LifecycleSource[] = [];
  let bytes = 0;
  for (const file of discovery.files) {
    const raw = await readBoundedRegularFileWithin(discovery.repositoryRoot, file, {
      maximumBytes: MAX_SCHEMA_SOURCE_FILE_BYTES,
      minimumBytes: 0,
      label: `Schema lifecycle source ${file}`,
    });
    bytes += raw.byteLength;
    if (bytes > MAX_SCHEMA_SOURCE_TOTAL_BYTES) {
      throw new TypeError('Schema lifecycle source coverage exceeds its aggregate byte ceiling.');
    }
    const source = decodeBoundedUtf8(raw, `Schema lifecycle source ${file}`);
    sources.push(Object.freeze({ file, source }));
  }
  return discoverSchemaLifecycleSourceBindings(sources);
}

export function assertSchemaLifecycleFixtureDiscriminator(
  raw: string,
  maximumBytes: number,
  pathValue: string,
  expectedValue: string,
  label: string,
): void {
  const document = parseBoundedJsonObject(raw, { label, maximumBytes });
  const segments = pathValue.startsWith('$.') ? pathValue.slice(2).split('.') : [];
  let values: unknown[] = [document];
  for (const segment of segments) {
    const traversesArray = segment.endsWith('[]');
    const field = traversesArray ? segment.slice(0, -2) : segment;
    const next: unknown[] = [];
    for (const value of values) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError(`${label} does not match its registered lifecycle discriminator.`);
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, field);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        throw new TypeError(`${label} does not match its registered lifecycle discriminator.`);
      }
      if (traversesArray) {
        if (!Array.isArray(descriptor.value)) {
          throw new TypeError(`${label} does not match its registered lifecycle discriminator.`);
        }
        for (const item of descriptor.value) next.push(item);
      } else {
        next.push(descriptor.value);
      }
    }
    values = next;
  }
  if (segments.length === 0 || values.length !== 1 || values[0] !== expectedValue) {
    throw new TypeError(`${label} does not match its registered lifecycle discriminator.`);
  }
}

function lifecycleShapeValues(document: unknown, shapePath: string, issues: string[]): readonly unknown[] {
  let values: readonly unknown[] = [document];
  for (const segment of shapePath === '$' ? [] : shapePath.slice(2).split('.')) {
    const listed = segment.endsWith('[]');
    const field = listed ? segment.slice(0, -2) : segment;
    const next: unknown[] = [];
    for (const value of values) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, field)) continue;
      const held = (value as Record<string, unknown>)[field];
      if (!listed) next.push(held);
      else if (Array.isArray(held)) for (const item of held) next.push(item);
      else if (held !== null) issues.push(`${shapePath} is not a list`);
    }
    values = next;
  }
  return values;
}

/**
 * Lists every way a document departs from its declared object keys and fixed
 * lists. A nested object may be absent or null. Where no key is required, an
 * entry may also use another form, such as a DNS record written as text.
 */
export function schemaLifecycleShapeIssues(
  document: unknown,
  shape: Pick<SchemaLifecycleShape, 'objects' | 'fixedArrays'>,
): readonly string[] {
  const issues: string[] = [];
  for (const object of shape.objects) {
    const alternatives = object.alternativeRequiredKeys.map((group) => group.keys);
    const declared = new Set([...object.requiredKeys, ...object.optionalKeys, ...alternatives.flat()]);
    for (const value of lifecycleShapeValues(document, object.path, issues)) {
      if (object.path !== '$' && value === null) continue;
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        if (object.requiredKeys.length) issues.push(`${object.path} is not an object`);
        continue;
      }
      for (const key of object.requiredKeys) {
        if (!Object.hasOwn(value, key)) issues.push(`${object.path} is missing ${key}`);
      }
      for (const keys of alternatives) {
        if (!keys.some((key) => Object.hasOwn(value, key))) issues.push(`${object.path} is missing one of ${keys.join(', ')}`);
      }
      if (object.unknownKeys !== 'reject') continue;
      for (const key of Object.keys(value)) {
        if (!declared.has(key)) issues.push(`${object.path} has undeclared ${key}`);
      }
    }
  }
  for (const fixed of shape.fixedArrays) {
    const held = lifecycleShapeValues(document, fixed.path, issues);
    if (!held.length || held.some((value) => JSON.stringify(value) !== JSON.stringify(fixed.values))) {
      issues.push(`${fixed.path} does not hold its fixed list`);
    }
  }
  return [...new Set(issues)];
}

export async function loadSchemaLifecycleHookModules(
  registry: SchemaLifecycleRegistry,
  discovery: SchemaSourceDiscovery,
): Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>> {
  buildSchemaLifecycleCompatibilityMatrix(registry);
  const admittedFiles = new Set(discovery.files);
  const exportsByModule = new Map<string, Set<string>>();
  for (const family of registry) {
    if (!('metadata' in family)) continue;
    for (const hook of family.metadata.hooks) {
      const module = boundedSafeRelativePath(
        hook.module,
        `Schema lifecycle hook module ${hook.id}`,
        MAX_SCHEMA_LIFECYCLE_STATIC_STRING_LENGTH,
      );
      if (!LIFECYCLE_CODE_EXTENSIONS.has(path.posix.extname(module).toLowerCase())) {
        throw new TypeError(`Schema lifecycle hook module must be executable source: ${module}.`);
      }
      if (!admittedFiles.has(module)) {
        throw new TypeError(`Schema lifecycle hook module is not an admitted source file: ${module}.`);
      }
      const names = exportsByModule.get(module) ?? new Set<string>();
      names.add(hook.exportName);
      exportsByModule.set(module, names);
      if (exportsByModule.size > MAX_SCHEMA_LIFECYCLE_HOOK_MODULES) {
        throw new TypeError('Schema lifecycle hook modules exceed their bounded entry ceiling.');
      }
    }
  }
  if (!exportsByModule.size) throw new TypeError('Schema lifecycle registry declares no verifier hooks.');

  const modules = new Map<string, Readonly<Record<string, unknown>>>();
  for (const [module, exportNames] of [...exportsByModule].sort(([left], [right]) => ordinalCompare(left, right))) {
    const absolute = path.resolve(discovery.repositoryRoot, module);
    if (!pathIsWithin(discovery.repositoryRoot, absolute)) {
      throw new TypeError(`Schema lifecycle hook module escapes the repository root: ${module}.`);
    }
    let namespace: Readonly<Record<string, unknown>>;
    try {
      namespace = await import(pathToFileURL(absolute).href) as Readonly<Record<string, unknown>>;
    } catch (cause) {
      throw new TypeError(`Schema lifecycle hook module could not be loaded: ${module}.`, { cause });
    }
    const snapshot = Object.create(null) as Record<string, unknown>;
    for (const exportName of [...exportNames].sort(ordinalCompare)) {
      const descriptor = Object.getOwnPropertyDescriptor(namespace, exportName);
      if (!descriptor || !('value' in descriptor) || typeof descriptor.value !== 'function') {
        throw new TypeError(`Schema lifecycle hook export is missing or is not callable: ${module}#${exportName}.`);
      }
      Object.defineProperty(snapshot, exportName, {
        value: descriptor.value,
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
    modules.set(module, Object.freeze(snapshot));
  }
  return modules;
}

function forwardsAllValuesFrom(source: string, facade: string, owner: string): boolean {
  const specifier = moduleForwardingSpecifier(source, facade);
  return specifier !== null && specifier.startsWith('.')
    && path.posix.normalize(path.posix.join(path.posix.dirname(facade), specifier)) === owner;
}

export function validateCasePortabilitySourceSnapshot(value: unknown): void {
  const sources = snapshotLifecycleSources(value);
  const sourceByPath = new Map(sources.map((source) => [source.file, source.source]));
  const sourceFiles = new Set(sourceByPath.keys());
  const facadePaths = new Set<string>();
  const adapterPaths = new Set<string>();
  const ownerPaths = new Set<string>();
  for (const [facade, owner] of CASE_DOMAIN_COMPATIBILITY_FACADES) {
    if (facadePaths.has(facade)) {
      throw new TypeError('Case domain compatibility facades contain a duplicate facade path.');
    }
    facadePaths.add(facade);
    ownerPaths.add(owner);
    if (!sourceByPath.has(facade) || !sourceByPath.has(owner)) {
      throw new TypeError(`Case domain compatibility facade is not source-covered: ${facade}.`);
    }
    if (!forwardsAllValuesFrom(sourceByPath.get(facade)!, facade, owner)) {
      throw new TypeError(`Case domain compatibility facade is stale or is not an exact re-export: ${facade}.`);
    }
  }
  for (const adapter of CASE_DOMAIN_RUNTIME_ADAPTERS) {
    if (adapterPaths.has(adapter) || facadePaths.has(adapter) || !sourceByPath.has(adapter)) {
      throw new TypeError(`Case domain runtime adapter is duplicated or not source-covered: ${adapter}.`);
    }
    adapterPaths.add(adapter);
  }

  const staticReExports = new Map<string, readonly string[]>();
  const canonicalConstants = new Set<string>([
    ...CASE_PORTABILITY_IDENTITY_CONSTANTS,
    ...CASE_PORTABILITY_BOUND_CONSTANTS,
  ]);
  for (const item of sources) {
    const sourceFile = ts.createSourceFile(item.file, item.source, ts.ScriptTarget.Latest, true, scriptKind(item.file));
    const diagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
    if (diagnostics.length) throw new TypeError(`Case portability source ${item.file} must contain valid source syntax.`);
    validateSourceAstBounds(sourceFile, item.file);
    if (item.file !== CASE_CONTRACT_OWNER) {
      const pending: ts.Node[] = [sourceFile];
      while (pending.length) {
        const node = pending.pop()!;
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && canonicalConstants.has(node.name.text)) {
          throw new TypeError(`Case portability constant is declared outside its canonical owner: ${item.file}#${node.name.text}.`);
        }
        ts.forEachChild(node, (child) => { pending.push(child); });
      }
    }
    const importedTargets = new Map<string, string>();
    for (const statement of sourceFile.statements) {
      if (!ts.isImportDeclaration(statement)
        || !ts.isStringLiteral(statement.moduleSpecifier)
        || !statement.importClause) continue;
      const target = resolveSourceModule(item.file, statement.moduleSpecifier.text, sourceFiles);
      if (!target) continue;
      if (statement.importClause.name) importedTargets.set(statement.importClause.name.text, target);
      const bindings = statement.importClause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) importedTargets.set(bindings.name.text, target);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) importedTargets.set(element.name.text, target);
      }
    }
    const targets = new Set<string>();
    for (const statement of sourceFile.statements) {
      if (ts.isExportDeclaration(statement)) {
        if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
          const target = resolveSourceModule(item.file, statement.moduleSpecifier.text, sourceFiles);
          if (target) targets.add(target);
        } else if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
          for (const element of statement.exportClause.elements) {
            const localName = element.propertyName?.text ?? element.name.text;
            const target = importedTargets.get(localName);
            if (target) targets.add(target);
          }
        }
      } else if (ts.isExportAssignment(statement)) {
        const expression = unwrapExpression(statement.expression);
        if (ts.isIdentifier(expression)) {
          const target = importedTargets.get(expression.text);
          if (target) targets.add(target);
        }
      }
    }
    staticReExports.set(item.file, Object.freeze([...targets]));
  }

  function reachesCaseOwner(file: string, visiting: Set<string>): boolean {
    if (ownerPaths.has(file) || facadePaths.has(file)) return true;
    if (visiting.has(file)) return false;
    visiting.add(file);
    return (staticReExports.get(file) ?? []).some((target) => reachesCaseOwner(target, visiting));
  }

  for (const adapter of adapterPaths) {
    if (!reachesCaseOwner(adapter, new Set<string>())) {
      throw new TypeError(`Case domain runtime adapter is stale: ${adapter}.`);
    }
  }
}

async function validateCasePortabilitySourceClosure(discovery: SchemaSourceDiscovery): Promise<void> {
  const sources: LifecycleSource[] = [];
  let inspectedBytes = 0;
  for (const file of discovery.files) {
    if (!LIFECYCLE_CODE_EXTENSIONS.has(path.posix.extname(file))) continue;
    const raw = await readBoundedRegularFileWithin(discovery.repositoryRoot, file, {
      maximumBytes: MAX_SCHEMA_SOURCE_FILE_BYTES,
      minimumBytes: 1,
      label: `Case portability source ${file}`,
    });
    inspectedBytes += raw.byteLength;
    if (inspectedBytes > MAX_SCHEMA_SOURCE_TOTAL_BYTES) {
      throw new TypeError('Case portability source closure exceeds its aggregate byte ceiling.');
    }
    sources.push(Object.freeze({
      file,
      source: decodeBoundedUtf8(raw, `Case portability source ${file}`),
    }));
  }
  validateCasePortabilitySourceSnapshot(sources);
}

export function validateWorkspacePortabilitySourceSnapshot(value: unknown): void {
  const sources = snapshotLifecycleSources(value);
  const sourceByPath = new Map(sources.map((source) => [source.file, source.source]));
  const facadePaths = new Set<string>();
  const ownerPaths = new Set<string>();
  for (const [facade, owner] of WORKSPACE_DOMAIN_COMPATIBILITY_FACADES) {
    if (facadePaths.has(facade)) {
      throw new TypeError('Workspace domain compatibility facades contain a duplicate facade path.');
    }
    facadePaths.add(facade);
    ownerPaths.add(owner);
    if (!sourceByPath.has(facade) || !sourceByPath.has(owner)) {
      throw new TypeError(`Workspace domain compatibility facade is not source-covered: ${facade}.`);
    }
    if (!forwardsAllValuesFrom(sourceByPath.get(facade)!, facade, owner)) {
      throw new TypeError(`Workspace domain compatibility facade is stale or is not an exact re-export: ${facade}.`);
    }
  }

  for (const item of sources) {
    if (item.file === WORKSPACE_CONTRACT_OWNER
      || (!facadePaths.has(item.file) && !ownerPaths.has(item.file))) continue;
    for (const name of [
      ...WORKSPACE_PORTABILITY_IDENTITY_CONSTANTS,
      ...WORKSPACE_PORTABILITY_BOUND_CONSTANTS,
    ]) {
      if (new RegExp(`\\b(?:const|let|var)\\s+${name}\\b`, 'u').test(item.source)) {
        throw new TypeError(`Workspace portability constant is declared outside its canonical owner: ${item.file}#${name}.`);
      }
    }
  }
}

async function validateWorkspacePortabilitySourceClosure(discovery: SchemaSourceDiscovery): Promise<void> {
  const sources: LifecycleSource[] = [];
  let inspectedBytes = 0;
  for (const file of discovery.files) {
    if (!LIFECYCLE_CODE_EXTENSIONS.has(path.posix.extname(file))) continue;
    const raw = await readBoundedRegularFileWithin(discovery.repositoryRoot, file, {
      maximumBytes: MAX_SCHEMA_SOURCE_FILE_BYTES,
      minimumBytes: 1,
      label: `Workspace portability source ${file}`,
    });
    inspectedBytes += raw.byteLength;
    if (inspectedBytes > MAX_SCHEMA_SOURCE_TOTAL_BYTES) {
      throw new TypeError('Workspace portability source closure exceeds its aggregate byte ceiling.');
    }
    sources.push(Object.freeze({
      file,
      source: decodeBoundedUtf8(raw, `Workspace portability source ${file}`),
    }));
  }
  validateWorkspacePortabilitySourceSnapshot(sources);
}

/**
 * Projects the routine compatibility matrix directly from the canonical
 * lifecycle registry. The repository validator still performs the byte and
 * digest reads below; this projection proves that every declared version,
 * migration, hook, bound, shape, serializer, privacy profile, consumer and
 * exact-output fixture link closes over that same metadata.
 */
export function buildSchemaLifecycleCompatibilityMatrix(registry: SchemaLifecycleRegistry) {
  if (registry.length < 1 || registry.length > 32) {
    throw new TypeError('Schema lifecycle compatibility matrix requires a bounded registry.');
  }
  const declaredContracts = registry.reduce((sum, family) => sum + family.contracts.length, 0);
  const declaredFixtures = registry.reduce((sum, family) => sum + family.fixtures.length, 0);
  const declaredCompatibility = registry.reduce((sum, family) => sum + family.compatibility.length, 0);
  if (declaredContracts > 512 || declaredFixtures > 1_024 || declaredCompatibility > 512) {
    throw new TypeError('Schema lifecycle compatibility matrix exceeds its aggregate bounds.');
  }
  let contracts = 0;
  let fixtures = 0;
  const families = registry.map((family) => {
    if (!('metadata' in family)) {
      throw new TypeError(`Schema lifecycle family ${family.id} must declare generated-coverage metadata.`);
    }
    const contractByCompatibility = new Map<string, typeof family.contracts>();
    for (const compatibility of family.compatibility) {
      const matching = family.contracts.filter((contract) => contract.compatibilityId === compatibility.id);
      contractByCompatibility.set(compatibility.id, matching);
    }
    const compatibility = family.compatibility.map((descriptor) => {
      const matching = contractByCompatibility.get(descriptor.id) ?? [];
      const versions = [...new Set(matching.map((contract) => contract.version))].sort((left, right) => left - right);
      if (versions.length !== descriptor.supportedVersions.length
        || versions.some((version, index) => version !== descriptor.supportedVersions[index])) {
        throw new TypeError(`Generated compatibility versions do not close for ${family.id}#${descriptor.id}.`);
      }
      const current = matching.find((contract) => contract.version === descriptor.currentVersion);
      if (!current) throw new TypeError(`Generated compatibility current version is missing for ${family.id}#${descriptor.id}.`);
      const readable = matching.some((contract) => contract.readable);
      const emitted = matching.some((contract) => contract.emitted);
      const disposition = readable && emitted
        ? 'reader_writer'
        : readable ? 'reader_only' : emitted ? 'output_only' : 'retired';
      const fixtureIds = new Set(matching.flatMap((contract) => contract.fixtureIds));
      const compatibilityFixtures = family.fixtures.filter((fixture) => fixtureIds.has(fixture.id));
      if (compatibilityFixtures.length !== fixtureIds.size) {
        throw new TypeError(`Generated compatibility fixtures do not close for ${family.id}#${descriptor.id}.`);
      }
      // Inputs and earlier document versions alike: every sample that names a
      // current result, or is declared to reach one, belongs in the summary.
      const migrationFixtures = compatibilityFixtures.filter((fixture) => fixture.role === 'input'
        || fixture.expectation === 'normalises_to_current_output'
        || fixture.expectedOutputFixtureId !== null);
      const expectedOutputs = migrationFixtures.map((fixture) => {
        if (!fixture.expectedOutputFixtureId
          && (descriptor.migration === 'normalize_to_current' || fixture.expectation === 'normalises_to_current_output')) {
          throw new TypeError(`Generated compatibility migration output is missing for ${family.id}#${fixture.id}.`);
        }
        if (!fixture.expectedOutputFixtureId) return null;
        const target = family.fixtures.find((candidate) => candidate.id === fixture.expectedOutputFixtureId);
        const targetContract = target && family.contracts.find((contract) => (
          contract.fixtureIds.includes(target.id)
          && contract.lifecycle === 'current'
          && contract.emitted
        ));
        if (!target || !targetContract || target.expectation === 'normalises_to_current_output') {
          throw new TypeError(`Generated compatibility migration output is invalid for ${family.id}#${fixture.id}.`);
        }
        return Object.freeze({ inputFixtureId: fixture.id, expectedOutputFixtureId: target.id });
      }).filter((value): value is NonNullable<typeof value> => value !== null);
      return Object.freeze({
        id: descriptor.id,
        schemaIdentity: descriptor.schema,
        supportedVersions: Object.freeze([...descriptor.supportedVersions]),
        currentVersion: descriptor.currentVersion,
        disposition,
        migration: descriptor.migration,
        futureVersionBehaviour: descriptor.futureVersionBehavior,
        writeSemantics: descriptor.writeSemantics,
        contractCount: matching.length,
        fixtureCount: compatibilityFixtures.length,
        expectedOutputs: Object.freeze(expectedOutputs),
      });
    });
    contracts += family.contracts.length;
    fixtures += family.fixtures.length;
    if (contracts > 512 || fixtures > 1_024) throw new TypeError('Schema lifecycle compatibility matrix exceeds its aggregate bounds.');
    const fixtureEvidence = family.fixtures.map((fixture) => Object.freeze({
      id: fixture.id,
      path: fixture.path,
      bytes: fixture.bytes,
      sha256: fixture.sha256,
      contentDigestSha256: fixture.contentDigestSha256,
      expectedOutputFixtureId: fixture.expectedOutputFixtureId,
    }));
    const metadata = family.metadata;
    const shapeReferences = new Set(metadata.consumerEdges.flatMap((edge) => edge.shapeIds));
    const boundReferences = new Set(metadata.consumerEdges.flatMap((edge) => edge.boundProfileIds));
    const hookReferences = new Set(metadata.consumerEdges.flatMap((edge) => edge.hookIds));
    const serialisationReferences = new Set(metadata.consumerEdges.map((edge) => edge.serialisationProfileId).filter(Boolean));
    const privacyReferences = new Set(metadata.consumerEdges.map((edge) => edge.privacyProfileId));
    const missingClosure = [
      ...shapeReferences].filter((id) => !metadata.shapes.some((item) => item.id === id)).length
      + [...boundReferences].filter((id) => !metadata.boundProfiles.some((item) => item.id === id)).length
      + [...hookReferences].filter((id) => !metadata.hooks.some((item) => item.id === id)).length
      + [...serialisationReferences].filter((id) => !metadata.serialisationProfiles.some((item) => item.id === id)).length
      + [...privacyReferences].filter((id) => !metadata.privacyProfiles.some((item) => item.id === id)).length;
    if (missingClosure) throw new TypeError(`Generated compatibility metadata does not close for ${family.id}.`);
    return Object.freeze({
      id: family.id,
      owner: family.owner,
      privacy: family.privacy,
      metadataVersion: metadata.metadataVersion,
      compatibility: Object.freeze(compatibility),
      fixtureEvidence: Object.freeze(fixtureEvidence),
      closure: Object.freeze({
        shapes: metadata.shapes.length,
        boundProfiles: metadata.boundProfiles.length,
        hooks: metadata.hooks.length,
        serialisationProfiles: metadata.serialisationProfiles.length,
        privacyProfiles: metadata.privacyProfiles.length,
        consumerEdges: metadata.consumerEdges.length,
        consumerRelationships: 'consumerRelationships' in metadata ? metadata.consumerRelationships.length : 0,
      }),
    });
  });
  const matrix = Object.freeze({
    version: 1 as const,
    familyCount: families.length,
    compatibilityCount: families.reduce((sum, family) => sum + family.compatibility.length, 0),
    contractCount: contracts,
    fixtureCount: fixtures,
    families: Object.freeze(families),
  });
  if (Buffer.byteLength(JSON.stringify(matrix), 'utf8') > MAX_SCHEMA_LIFECYCLE_MATRIX_BYTES) {
    throw new TypeError('Schema lifecycle compatibility matrix exceeds its serialised byte bound.');
  }
  return matrix;
}

export async function validateSchemaLifecycleRepository(
  registry: SchemaLifecycleRegistry,
  discovery: SchemaSourceDiscovery,
): Promise<void> {
  const snapshot = await prepareSchemaLifecycleRepositorySnapshot(registry, discovery);
  validatePreparedSchemaLifecycleRepository(registry, snapshot);
}

type PreparedFixture = Readonly<{
  bytes: number;
  contentBase64: string;
  sha256: string;
}>;

export type PreparedSchemaLifecycleRepository = Readonly<{
  bindings: SchemaLifecycleSourceBindings;
  discoveryFiles: ReadonlySet<string>;
  fixtureByPath: ReadonlyMap<string, PreparedFixture>;
  hookModules: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
}>;

function validatePreparedSchemaLifecycleStructure(
  registry: SchemaLifecycleRegistry,
  snapshot: PreparedSchemaLifecycleRepository,
): void {
  buildSchemaLifecycleCompatibilityMatrix(registry);
  const { bindings, discoveryFiles, hookModules } = snapshot;
  validateSchemaLifecycleDefinitionCoverage(bindings);
  if (bindings.registryEntries.length !== registry.length) {
    throw new TypeError('Schema lifecycle source registry and runtime registry lengths do not match.');
  }
  for (let index = 0; index < registry.length; index += 1) {
    if (bindings.registryEntries[index]?.owner !== registry[index]?.owner) {
      throw new TypeError(`Schema lifecycle runtime family owner does not match registry entry ${index + 1}.`);
    }
  }

  const declaredHookModules = [...hookModules.keys()].sort(ordinalCompare);
  for (const module of declaredHookModules) {
    if (!discoveryFiles.has(module)) {
      throw new TypeError(`Schema lifecycle hook module is not an admitted source file: ${module}.`);
    }
  }

  const fixturePaths = new Set<string>();
  const hookModulePaths = new Set<string>();
  let declaredFixtureBytes = 0;
  for (const family of registry) {
    for (const fixture of family.fixtures) {
      if (fixturePaths.has(fixture.path)) throw new TypeError(`Schema lifecycle fixture path is duplicated: ${fixture.path}.`);
      fixturePaths.add(fixture.path);
      if (fixture.bytes > MAX_SCHEMA_LIFECYCLE_FIXTURE_BYTES - declaredFixtureBytes) {
        throw new TypeError('Schema lifecycle fixtures exceed their aggregate byte ceiling.');
      }
      declaredFixtureBytes += fixture.bytes;
    }
    if (!('metadata' in family)) continue;
    for (const hook of family.metadata.hooks) {
      hookModulePaths.add(hook.module);
      if (!hookModules.has(hook.module)) {
        throw new TypeError(`Schema lifecycle hook module was not loaded from the canonical registry: ${hook.module}.`);
      }
      const module = hookModules.get(hook.module)!;
      const descriptor = Object.getOwnPropertyDescriptor(module, hook.exportName);
      if (!descriptor || !('value' in descriptor) || typeof descriptor.value !== 'function') {
        throw new TypeError(`Schema lifecycle hook export is missing or is not callable: ${hook.module}#${hook.exportName}.`);
      }
    }
  }
  const referencedHookModules = [...hookModulePaths].sort(ordinalCompare);
  if (declaredHookModules.length !== referencedHookModules.length
    || declaredHookModules.some((value, index) => value !== referencedHookModules[index])) {
    throw new TypeError('Schema lifecycle loaded hook modules are stale or incomplete.');
  }

}

export async function prepareSchemaLifecycleRepositorySnapshot(
  registry: SchemaLifecycleRegistry,
  discovery: SchemaSourceDiscovery,
): Promise<PreparedSchemaLifecycleRepository> {
  await validateCasePortabilitySourceClosure(discovery);
  await validateWorkspacePortabilitySourceClosure(discovery);
  const bindings = await repositoryLifecycleBindings(discovery);
  const hookModules = await loadSchemaLifecycleHookModules(registry, discovery);
  const fixtureByPath = new Map<string, PreparedFixture>();
  const snapshot = Object.freeze({
    bindings,
    discoveryFiles: new Set(discovery.files),
    fixtureByPath,
    hookModules,
  });
  validatePreparedSchemaLifecycleStructure(registry, snapshot);

  let fixtureBytes = 0;
  for (const family of registry) {
    for (const fixture of family.fixtures) {
      const raw = await readBoundedRegularFileWithin(discovery.repositoryRoot, fixture.path, {
        maximumBytes: fixture.bytes,
        minimumBytes: fixture.bytes,
        label: `Schema lifecycle fixture ${fixture.id}`,
      });
      fixtureBytes += raw.byteLength;
      if (fixtureBytes > MAX_SCHEMA_LIFECYCLE_FIXTURE_BYTES) {
        throw new TypeError('Schema lifecycle fixtures exceed their aggregate byte ceiling.');
      }
      fixtureByPath.set(fixture.path, Object.freeze({
        bytes: raw.byteLength,
        contentBase64: raw.toString('base64'),
        sha256: createHash('sha256').update(raw).digest('hex'),
      }));
    }
  }
  return snapshot;
}

export function validatePreparedSchemaLifecycleRepository(
  registry: SchemaLifecycleRegistry,
  snapshot: PreparedSchemaLifecycleRepository,
): void {
  validatePreparedSchemaLifecycleStructure(registry, snapshot);
  let actualFixtureBytes = 0;
  for (const family of registry) {
    for (const fixture of family.fixtures) {
      const prepared = snapshot.fixtureByPath.get(fixture.path);
      if (!prepared) {
        throw new TypeError(`Schema lifecycle fixture ${fixture.id} is not present in the prepared repository snapshot.`);
      }
      if (prepared.bytes !== fixture.bytes) {
        throw new TypeError(`Schema lifecycle fixture ${fixture.id} does not match its registered byte length.`);
      }
      actualFixtureBytes += prepared.bytes;
      if (actualFixtureBytes > MAX_SCHEMA_LIFECYCLE_FIXTURE_BYTES) {
        throw new TypeError('Schema lifecycle fixtures exceed their aggregate byte ceiling.');
      }
      if (prepared.sha256 !== fixture.sha256) {
        throw new TypeError(`Schema lifecycle fixture ${fixture.id} does not match its registered SHA-256.`);
      }
      if ('metadata' in family) {
        const shape = family.metadata.shapes.find((candidate) => (fixture.shapeId
          ? candidate.id === fixture.shapeId
          : candidate.schema === fixture.schema && candidate.versions.includes(fixture.version)));
        if (!shape) {
          throw new TypeError(`Schema lifecycle fixture ${fixture.id} does not name a registered shape.`);
        }
        const label = `Schema lifecycle fixture ${fixture.id}`;
        const raw = decodeBoundedUtf8(Buffer.from(prepared.contentBase64, 'base64'), label);
        if (shape.discriminator) {
          assertSchemaLifecycleFixtureDiscriminator(
            raw,
            fixture.bytes,
            shape.discriminator.path,
            shape.discriminator.value,
            label,
          );
        }
        const issues = schemaLifecycleShapeIssues(parseBoundedJsonObject(raw, { label, maximumBytes: fixture.bytes }), shape);
        if (issues.length) {
          throw new TypeError(`${label} does not match its declared shape: ${issues.slice(0, 3).join('; ')}.`);
        }
      }
    }
  }
}
