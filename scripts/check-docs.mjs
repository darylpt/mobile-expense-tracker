#!/usr/bin/env node
// Deterministic documentation/config consistency checks for CI and local gates.
//
// Usage:
//   node scripts/check-docs.mjs
//   node scripts/check-docs.mjs --self-test
//
// Checks:
// - relative Markdown file/directory links in root maps and workflow docs
//   (skips http/https/mailto/fragments and fenced code blocks; workspace
//   sibling links outside this checkout are reported and skipped)
// - latest Supabase migration prefix vs README range and project-spec list
// - DB_VERSION vs project-spec `DB version`
// - APP_VERSION vs package.json version
// - next.config.ts sets a turbopack root

import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const LINK_DOCS = [
  'ARCHITECTURE_MAP.md',
  'AGENTS.md',
  'README.md',
  'DESIGN.md',
  'DESIGN_DECISIONS.md',
  'specs/budget-ux-improvements.md',
  '.agents/workflow.md',
];

// Repo-external workspace siblings are not checked out in CI. These links are
// allowed only for the documented sibling paths; everything else escaping the
// repo root is a failure so typos are not hidden.
const WORKSPACE_SIBLING_PREFIXES = [
  ['..', '..', 'household-assistant'],
  ['..', '..', 'home-cycle'],
  ['..', '..', 'pantry-plan'],
  ['..', '..', 'trading-assistant'],
];

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function stripFencedCode(markdown) {
  const lines = markdown.split(/\r?\n/);
  let fence = null;
  return lines.map((line) => {
    const match = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length) {
        fence = null;
      }
      return '';
    }
    if (match) {
      fence = match[1];
      return '';
    }
    return line;
  });
}

export function extractMarkdownLinks(markdown) {
  const lines = stripFencedCode(markdown);
  const links = [];
  const inlineRe = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
  const definitionRe = /^\s*\[[^\]]+\]:\s*(\S+)/;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    let match;
    while ((match = inlineRe.exec(line)) !== null) {
      let target = match[1];
      if (target.startsWith('<') && target.endsWith('>')) {
        target = target.slice(1, -1);
      }
      links.push({ line: index + 1, target });
    }
    const definition = definitionRe.exec(line);
    if (definition) {
      links.push({ line: index + 1, target: definition[1] });
    }
  }
  return links;
}

/**
 * Classify a Markdown link target relative to the document containing it.
 * Returns `{ kind: 'skip' }`, `{ kind: 'workspace-sibling' }`, `{ kind: 'local',
 * resolved }`, or `{ kind: 'outside', resolved }`.
 */
export function classifyLink(rawTarget, documentDir, repoRoot = ROOT) {
  const trimmed = rawTarget.trim();
  if (!trimmed) return { kind: 'skip' };
  if (trimmed.startsWith('#')) return { kind: 'skip' };
  if (trimmed.startsWith('//')) return { kind: 'skip' };
  if (SCHEME_RE.test(trimmed)) return { kind: 'skip' };

  const pathPart = trimmed.split('#')[0].split('?')[0];
  if (!pathPart) return { kind: 'skip' };
  let decoded;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    decoded = pathPart;
  }

  const resolved = resolve(documentDir, decoded);
  const rel = relative(repoRoot, resolved);
  if (rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))) {
    return { kind: 'local', resolved };
  }

  const segments = resolved.split(sep);
  const repoParent = dirname(repoRoot);
  const parentSegments = repoParent.split(sep);
  const isWorkspaceSibling = WORKSPACE_SIBLING_PREFIXES.some((prefix) => {
    const resolvedPrefix = resolve(repoRoot, ...prefix);
    return resolved === resolvedPrefix || resolved.startsWith(resolvedPrefix + sep);
  });
  if (isWorkspaceSibling && segments.length >= parentSegments.length) {
    return { kind: 'workspace-sibling', resolved };
  }
  return { kind: 'outside', resolved };
}

export function parseVersionFile(source) {
  return /APP_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/.exec(source)?.[1] ?? null;
}

export function parseDbVersionConstant(source) {
  return /export\s+const\s+DB_VERSION\s*=\s*(\d+)/.exec(source)?.[1] ?? null;
}

export function parseProjectSpecDbVersion(source) {
  return /\*\*DB version:\*\*\s*(\d+)/.exec(source)?.[1] ?? null;
}

export function parseReadmeMigrationEnd(source) {
  return /001 through (\d{3})/.exec(source)?.[1] ?? null;
}

export function parseProjectSpecMigrationList(source) {
  const entries = [];
  const lineRe = /^\d+\.\s+`(\d{3}_[^`]+\.sql)`/gm;
  let match;
  while ((match = lineRe.exec(source)) !== null) {
    entries.push(match[1]);
  }
  return entries;
}

export function hasTurbopackRoot(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const match = /\bturbopack\s*:\s*\{/.exec(withoutComments);
  if (!match) return false;
  const start = match.index + match[0].length;
  let depth = 1;
  let quote = null;
  let escaped = false;
  let end = withoutComments.length;
  for (let cursor = start; cursor < withoutComments.length; cursor += 1) {
    const char = withoutComments[cursor];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        end = cursor;
        break;
      }
    }
  }
  const block = withoutComments.slice(start, end);
  const isIdentifier = (char) => typeof char === 'string' && /[A-Za-z0-9_$]/.test(char);
  let blockDepth = 0;
  quote = null;
  escaped = false;
  for (let i = 0; i < block.length; i += 1) {
    const char = block[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{' || char === '[' || char === '(') {
      blockDepth += 1;
      continue;
    }
    if (char === '}' || char === ']' || char === ')') {
      blockDepth -= 1;
      continue;
    }
    if (
      blockDepth === 0 &&
      block.startsWith('root', i) &&
      !isIdentifier(block[i - 1]) &&
      !isIdentifier(block[i + 4])
    ) {
      let next = i + 4;
      while (next < block.length && /\s/.test(block[next])) next += 1;
      if (next >= block.length || block[next] === ':' || block[next] === ',') return true;
    }
  }
  return false;
}

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function checkLinks(errors) {
  let checked = 0;
  let siblingSkipped = 0;
  for (const doc of LINK_DOCS) {
    const docPath = join(ROOT, doc);
    let markdown;
    try {
      markdown = await readFile(docPath, 'utf8');
    } catch {
      errors.push(`missing link-check document: ${doc}`);
      continue;
    }
    const docDir = dirname(docPath);
    for (const link of extractMarkdownLinks(markdown)) {
      const classified = classifyLink(link.target, docDir, ROOT);
      if (classified.kind === 'skip') continue;
      if (classified.kind === 'workspace-sibling') {
        siblingSkipped += 1;
        continue;
      }
      if (classified.kind === 'outside') {
        errors.push(
          `${doc}:${link.line} link escapes the repository outside known workspace siblings: ${link.target}`,
        );
        continue;
      }
      checked += 1;
      if (!(await exists(classified.resolved))) {
        errors.push(`${doc}:${link.line} missing link target: ${link.target}`);
      }
    }
  }
  return { checked, siblingSkipped };
}

async function checkMigrations(errors) {
  let migrationFiles;
  try {
    migrationFiles = (await readdir(join(ROOT, 'supabase/migrations')))
      .filter((name) => /^\d{3}_.*\.sql$/.test(name))
      .sort();
  } catch {
    errors.push('missing supabase/migrations directory');
    return null;
  }
  if (migrationFiles.length === 0) {
    errors.push('no migration files found in supabase/migrations');
    return null;
  }
  const latestFile = migrationFiles[migrationFiles.length - 1];
  const latestPrefix = latestFile.slice(0, 3);

  const readme = await readFile(join(ROOT, 'README.md'), 'utf8');
  const readmeEnd = parseReadmeMigrationEnd(readme);
  if (!readmeEnd) {
    errors.push('README.md: missing `001 through NNN` migration range');
  } else if (readmeEnd !== latestPrefix) {
    errors.push(
      `README.md migration range ends at ${readmeEnd}, latest migration is ${latestPrefix} (${latestFile})`,
    );
  }

  const projectSpec = await readFile(join(ROOT, 'specs/project-spec.md'), 'utf8');
  const listed = parseProjectSpecMigrationList(projectSpec);
  if (listed.length === 0) {
    errors.push('specs/project-spec.md: missing migration list entries');
  } else {
    const latestListed = listed[listed.length - 1];
    const listedPrefix = latestListed.slice(0, 3);
    if (listedPrefix !== latestPrefix) {
      errors.push(
        `specs/project-spec.md latest migration entry is ${latestListed}, latest migration is ${latestFile}`,
      );
    } else if (latestListed !== latestFile) {
      errors.push(
        `specs/project-spec.md latest migration filename ${latestListed} does not match ${latestFile}`,
      );
    }
  }

  return `001–${latestPrefix}`;
}

async function checkDbVersion(errors) {
  const constants = await readFile(join(ROOT, 'src/lib/constants.ts'), 'utf8');
  const projectSpec = await readFile(join(ROOT, 'specs/project-spec.md'), 'utf8');
  const dbVersion = parseDbVersionConstant(constants);
  const specVersion = parseProjectSpecDbVersion(projectSpec);
  if (!dbVersion) {
    errors.push('src/lib/constants.ts: could not read DB_VERSION');
  }
  if (!specVersion) {
    errors.push('specs/project-spec.md: could not read `**DB version:** N`');
  }
  if (dbVersion && specVersion && dbVersion !== specVersion) {
    errors.push(
      `DB_VERSION mismatch: constants.ts has ${dbVersion}, specs/project-spec.md has ${specVersion}`,
    );
  }
  return dbVersion;
}

async function checkAppVersion(errors) {
  const versionSource = await readFile(join(ROOT, 'src/lib/version.ts'), 'utf8');
  const packageJson = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const appVersion = parseVersionFile(versionSource);
  if (!appVersion) {
    errors.push('src/lib/version.ts: could not read APP_VERSION');
  }
  if (!packageJson.version) {
    errors.push('package.json: missing version');
  }
  if (appVersion && packageJson.version && appVersion !== packageJson.version) {
    errors.push(
      `APP_VERSION mismatch: src/lib/version.ts has ${appVersion}, package.json has ${packageJson.version}`,
    );
  }
  return appVersion;
}

async function checkTurbopackRoot(errors) {
  const config = await readFile(join(ROOT, 'next.config.ts'), 'utf8');
  if (!hasTurbopackRoot(config)) {
    errors.push('next.config.ts: missing turbopack root configuration');
  }
}

async function runChecks() {
  const errors = [];
  const links = await checkLinks(errors);
  const migrations = await checkMigrations(errors);
  const dbVersion = await checkDbVersion(errors);
  const appVersion = await checkAppVersion(errors);
  await checkTurbopackRoot(errors);

  if (errors.length > 0) {
    console.error(`Docs check failed with ${errors.length} issue(s):`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }

  console.log('Docs check passed:');
  console.log(
    `  - Relative links: ${links.checked} local target(s) verified, ${links.siblingSkipped} workspace-sibling link(s) skipped in ${LINK_DOCS.length} docs`,
  );
  console.log(`  - Migrations: ${migrations} (README range + project-spec latest entry)`);
  console.log(`  - DB version: ${dbVersion} (constants.ts + project-spec)`);
  console.log(`  - App version: ${appVersion} (version.ts + package.json)`);
  console.log('  - Turbopack root: configured in next.config.ts');
}

function runSelfTest() {
  const md = [
    '[local](docs/a.md#frag)',
    '[external](https://example.com/x)',
    '[mail](mailto:a@b.c)',
    '[anchor](#section)',
    '```md',
    '[ignored](missing.md)',
    '```',
    '[sibling](../../household-assistant/README.md)',
    '[escaped](../../other/README.md)',
  ].join('\n');
  const links = extractMarkdownLinks(md);
  assert.deepEqual(
    links.map((link) => link.target),
    [
      'docs/a.md#frag',
      'https://example.com/x',
      'mailto:a@b.c',
      '#section',
      '../../household-assistant/README.md',
      '../../other/README.md',
    ],
  );
  assert.equal(classifyLink('#section', '/repo/docs', '/repo').kind, 'skip');
  assert.equal(classifyLink('https://example.com/x', '/repo', '/repo').kind, 'skip');
  assert.equal(classifyLink('mailto:a@b.c', '/repo', '/repo').kind, 'skip');
  assert.equal(
    classifyLink('../../household-assistant/README.md', '/repo', '/repo').kind,
    'workspace-sibling',
  );
  assert.equal(classifyLink('../../other/README.md', '/repo', '/repo').kind, 'outside');
  assert.equal(classifyLink('docs/a.md', '/repo', '/repo').kind, 'local');

  assert.equal(parseVersionFile("export const APP_VERSION = '1.2.3';"), '1.2.3');
  assert.equal(parseDbVersionConstant('export const DB_VERSION = 20;'), '20');
  assert.equal(parseProjectSpecDbVersion('**DB version:** 20 (current).'), '20');
  assert.equal(parseReadmeMigrationEnd('run 001 through 019'), '019');
  assert.deepEqual(
    parseProjectSpecMigrationList('1. `001_a.sql` — a\n2. `019_b.sql` — b\n'),
    ['001_a.sql', '019_b.sql'],
  );
  assert.equal(hasTurbopackRoot('const c = { turbopack: { root: resolve(__dirname) } };'), true);
  assert.equal(hasTurbopackRoot('const c = { output: "export" };'), false);
  assert.equal(hasTurbopackRoot('// turbopack: { root: x }\nconst c = {};'), false);
  assert.equal(
    hasTurbopackRoot("const c = { turbopack: { other: true }, root: '/tmp' };"),
    false,
  );
  assert.equal(
    hasTurbopackRoot("const c = { turbopack: { rules: { x: { root: 'y' } } } };"),
    false,
  );
  assert.equal(
    hasTurbopackRoot(
      "const c = { turbopack: { rules: { x: {} }, root: resolve(__dirname) } };",
    ),
    true,
  );
  assert.ok(dirname('/a/b') === '/a');
  console.log('Docs check self-test passed.');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
  } else {
    await runChecks();
  }
}
