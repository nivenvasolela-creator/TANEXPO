// Lists every piece of user-visible English text in src/ (JSX text, visible attributes,
// UI-ish string literals and template strings), so Swahili coverage can be checked.
// Usage: node scripts/i18n-extract.mjs [--json out.json]
//        node scripts/i18n-extract.mjs --missing   (text with no Swahili in src/i18n/swDictionary.ts;
//        names and codes that stay as they are go in scripts/i18n-keep.json)
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('src');
// discoverPlaces.ts: place descriptions wait for a native speaker (docs/DISCOVER.md); shown with data-no-translate.
const SKIP_FILES = [/translations\.ts$/, /i18n\/sw/, /placeCoordinates\.ts$/, /discoverPlaces\.ts$/, /\.test\./];
const VISIBLE_ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt', 'label', 'hint', 'emptyText']);
const NON_UI_CALLS = new Set(['require', 'import', 'getItem', 'setItem', 'removeItem', 'querySelector', 'querySelectorAll',
  'addEventListener', 'removeEventListener', 'fetch', 'apiFetch', 'request', 'includes', 'startsWith', 'endsWith', 'split',
  'replace', 'match', 'test', 'getAttribute', 'setAttribute', 'createElement', 'matchMedia', 'toLocaleString', 'toLocaleDateString',
  'Intl.NumberFormat', 'classList.add', 'classList.remove', 'classList.toggle', 'classList.contains', 't', 'console.log', 'console.error', 'console.warn']);

const SKIP_VARS = new Set(['initialProviders', 'initialListings', 'initialBookings', 'initialReviews', 'initialTransactions', 'initialLeads', 'MAP_PROVIDERS', 'PROVIDER_COORDINATES']);
let SERVER = false;
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|ts)$/.test(f) && !SKIP_FILES.some((r) => r.test(p))) files.push(p);
  }
})(ROOT);

const looksLikeText = (s) => {
  const v = s.trim();
  if (v.length < 2 || !/[A-Za-z]{2}/.test(v)) return false;
  if (/^(https?:|\/|#|\.\/|data:|mailto:|tel:)/.test(v)) return false;
  if (/^[a-z0-9_.:\-/[\]#%()]+$/.test(v) && !/ /.test(v)) return false; // ids, keys, css tokens
  if (/\b(flex|grid|px-|py-|text-\[|bg-|rounded|w-\d|h-\d|border|items-|justify-|gap-|min-h|max-w|dark:|hover:|shadow)/.test(v)) return false;
  if (/^[A-Z_]+$/.test(v)) return false; // CONSTANTS
  if (/^(GET|POST|PUT|PATCH|DELETE)$/.test(v)) return false;
  return true;
};

const out = new Map();
const add = (text, file, kind) => {
  const v = text.replace(/\s+/g, ' ').trim();
  if (!looksLikeText(v)) return;
  if (!out.has(v)) out.set(v, { text: v, files: new Set(), kind });
  out.get(v).files.add(path.relative(process.cwd(), file));
};

const calleeName = (n) => {
  const e = n.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) {
    const left = ts.isIdentifier(e.expression) ? e.expression.text + '.' : ts.isPropertyAccessExpression(e.expression) ? e.expression.name.text + '.' : '';
    return NON_UI_CALLS.has(left + e.name.text) ? left + e.name.text : e.name.text;
  }
  return '';
};

const serverFiles = ['server.ts', 'server/api.ts', 'server/auth.ts', 'server/media.ts', 'server/guards.ts', 'server/phone.ts', 'server/payments/routes.ts', 'server/smart.ts', 'server/offlinePayments.ts', 'server/licences.ts'].map((f) => path.resolve(f));
for (const file of [...files, ...serverFiles]) {
  SERVER = serverFiles.includes(file);
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (node, ctx) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    // Operator-written demo content (served from the server in production) is not app text.
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && SKIP_VARS.has(node.name.text)) return;
    if (SERVER && !(ts.isPropertyAssignment(node) || ts.isCallExpression(node) || ts.isObjectLiteralExpression(node) || ts.isSourceFile(node) || ts.isBlock(node) || ts.isStatement(node) || ts.isExpression(node) || ts.isFunctionLike(node) || ts.isVariableDeclarationList(node) || ts.isVariableDeclaration(node) || ts.isCaseBlock(node) || ts.isCaseClause(node) || ts.isDefaultClause(node) || ts.isCatchClause(node) || ts.isParameter(node))) return;
    if (SERVER && ts.isPropertyAssignment(node)) {
      if (ts.isIdentifier(node.name) && ['error', 'message'].includes(node.name.text)) {
        const v = node.initializer;
        if (ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v)) add(v.text, file, 'server');
        if (ts.isTemplateExpression(v)) { let s = v.head.text; v.templateSpans.forEach((sp, i) => (s += `{${i}}` + sp.literal.text)); add(s, file, 'server'); }
      }
      ts.forEachChild(node, (c) => visit(c, ctx));
      return;
    }
    if (SERVER && (ts.isStringLiteral(node) || ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node))) return;
    if (ts.isJsxText(node)) add(node.text, file, 'jsx');
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(src);
      if (name === 'className' || name === 'key' || name === 'id' || name === 'type' || name === 'href' || name === 'src' || name.startsWith('data-')) return;
      if (VISIBLE_ATTRS.has(name) && node.initializer && ts.isStringLiteral(node.initializer)) add(node.initializer.text, file, 'attr');
    }
    if (ts.isCallExpression(node)) {
      const c = calleeName(node);
      if (NON_UI_CALLS.has(c)) {
        // t('key', 'Fallback'): the fallback is English UI only when no Swahili key exists; recorded separately
        if (c === 't' && node.arguments[1] && ts.isStringLiteral(node.arguments[1])) add(node.arguments[1].text, file, 't-fallback');
        return;
      }
    }
    if (ts.isElementAccessExpression(node)) return;
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && ['className', 'id', 'key', 'icon', 'emoji', 'photo', 'featuredImage', 'url', 'href', 'src', 'heroGradient', 'color', 'gradient', 'badgeClass'].includes(node.name.text)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const p = node.parent;
      if (p && (ts.isJsxAttribute(p) || ts.isLiteralTypeNode(p) || ts.isCaseClause(p))) return;
      if (p && ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(p.operatorToken.kind)) return;
      if (node.text.includes(' ') || /^[A-Z][a-z]/.test(node.text)) add(node.text, file, 'literal');
    }
    if (ts.isTemplateExpression(node)) {
      let s = node.head.text;
      node.templateSpans.forEach((sp, i) => (s += `{${i}}` + sp.literal.text));
      if (!/^[\s{}\d]*$/.test(s.replace(/\{\d+\}/g, ''))) add(s, file, 'template');
    }
    ts.forEachChild(node, (c) => visit(c, ctx));
  };
  visit(src);
}

const list = [...out.values()].map((e) => ({ ...e, files: [...e.files] }));
if (process.argv[2] === '--missing') {
  const dict = fs.readFileSync('src/i18n/swDictionary.ts', 'utf8');
  const have = new Set([...dict.matchAll(/^  ("(?:[^"\\]|\\.)*"): /gm)].map((m) => JSON.parse(m[1])));
  const keep = new Set(JSON.parse(fs.readFileSync('scripts/i18n-keep.json', 'utf8')));
  const missing = list.filter((e) => !have.has(e.text) && !keep.has(e.text));
  for (const e of missing) console.log(`${e.files.join(',')}: ${e.text}`);
  console.log(`${missing.length} of ${list.length} strings have no Swahili`);
  process.exit(missing.length ? 1 : 0);
}
if (process.argv[2] === '--json') fs.writeFileSync(process.argv[3], JSON.stringify(list, null, 1));
console.log(`${list.length} strings`, Object.entries(list.reduce((a, e) => ((a[e.kind] = (a[e.kind] || 0) + 1), a), {})));
