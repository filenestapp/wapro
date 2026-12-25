import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/**
 * Reads the extension's own source and finds text that a person can see.
 * Only files that end up in a build count: they are followed from the entry points.
 *
 * It reads one place at a time and does not follow values, so it misses:
 * - a text kept in a variable or an array and shown somewhere else;
 * - `throw new Error('...')` and errors from the server or WhatsApp, which some pages show as they are;
 * - a property, attribute or function that is not in the lists below, such as `error: '...'` in a result;
 * - a returned text that does not read like a sentence, such as `return 'Copy'`.
 */
export const ROOT = path.resolve(__dirname, '../..');
export const PANEL_ENTRY = 'src/main.tsx';
export const CONTENT_ENTRY = 'content/content.ts';
export const INJECT_ENTRY = 'content/wa-inject.ts';

export interface Finding {
  file: string;
  line: number;
  text: string;
}

const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];
const isFile = (file: string) => fs.existsSync(file) && fs.statSync(file).isFile();

const resolveImport = (from: string, name: string) => {
  const base = name.startsWith('@/') ? path.join(ROOT, 'src', name.slice(2)) : path.resolve(path.dirname(from), name);
  for (const candidate of [base, base.replace(/\.js$/, '')]) {
    const found = EXTENSIONS.map(ext => candidate + ext).find(isFile);
    if (found) return found;
  }
  return undefined;
};

export function filesOf(entry: string): string[] {
  const seen = new Set<string>();
  const visit = (file?: string) => {
    if (!file || seen.has(file) || !/\.[jt]sx?$/.test(file) || /[\\/]i18n[\\/]/.test(file)) return;
    seen.add(file);
    for (const { fileName } of ts.preProcessFile(fs.readFileSync(file, 'utf8'), true, true).importedFiles) {
      if (/^(\.|@\/)/.test(fileName)) visit(resolveImport(file, fileName));
    }
  };
  visit(path.join(ROOT, entry));
  return [...seen].sort();
}

const parse = (file: string, source = fs.readFileSync(file, 'utf8')) =>
  ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, /\.ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.TSX);

const finding = (source: ts.SourceFile, node: ts.Node, text: string): Finding => ({
  file: path.relative(ROOT, source.fileName).split(path.sep).join('/'),
  line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
  text: text.replace(/\s+/g, ' ').trim(),
});

const calleeName = (node: ts.CallExpression) => {
  const callee = node.expression;
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
};
const TRANSLATE = new Set(['t', 'contentT', 'translate', 'tr']);
const isTranslation = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && TRANSLATE.has(calleeName(node));

/** Every literal key passed to t(...), also through `a ? 'x' : 'y'`. */
export function usedKeys(file: string, source?: string): Finding[] {
  const sf = parse(file, source);
  const found: Finding[] = [];
  const keys = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) found.push(finding(sf, node, node.text));
    else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(keys);
    else if (ts.isParenthesizedExpression(node)) keys(node.expression);
    else if (ts.isBinaryExpression(node)) [node.left, node.right].forEach(keys);
  };
  const visit = (node: ts.Node) => {
    if (isTranslation(node) && node.arguments[0]) keys(node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const VISIBLE_ATTRIBUTES = new Set([
  'title', 'placeholder', 'alt', 'aria-label', 'label', 'description', 'confirmText', 'cancelText',
  'message', 'text', 'subtitle', 'tooltip', 'hint', 'emptyText',
]);
const VISIBLE_DOM = new Set(['title', 'textContent', 'innerText', 'innerHTML', 'placeholder', 'ariaLabel', 'alt']);
const VISIBLE_PROPERTIES = new Set(['title', 'message', 'label', 'description', 'placeholder', 'confirmText', 'cancelText']);
const VISIBLE_CALLS = new RegExp(`^(${[
  'alert', 'confirm', 'prompt', 'showToast', 'showNotification', 'showTranslationError',
  'showNonBlockingNotice', 'createTextNode',
  'setError', 'setErrorMsg', 'setInitError', 'setEventTimeError', 'setSyncStatus',
  'createModalHeader', 'createButton', 'createTextArea', 'resetButtonState', 'showSyncButton',
].join('|')})$`);
/** Values that choose a kind of notice and are never shown. */
const NOTICE_KINDS = new Set(['error', 'success', 'warning', 'info']);

/** The words left in a literal once markup, styles and symbols are taken away. */
const words = (value: string) => {
  const text = value
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&\w+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /[A-Za-z]{2}|[\u4e00-\u9fff]/.test(text) ? text : '';
};

/** Literals that an expression can show. The text after `t('key') ||` never shows, because the key exists. */
function literals(node: ts.Node, out: Array<[ts.Node, string]> = []): Array<[ts.Node, string]> {
  if (ts.isStringLiteralLike(node)) out.push([node, node.text]);
  else if (ts.isTemplateExpression(node)) {
    out.push([node, [node.head.text, ...node.templateSpans.map(span => span.literal.text)].join(' … ')]);
    node.templateSpans.forEach(span => literals(span.expression, out));
  } else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(part => literals(part, out));
  else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) literals(node.expression, out);
  else if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) literals(node.right, out);
    else if (operator === ts.SyntaxKind.PlusToken) [node.left, node.right].forEach(part => literals(part, out));
    else if (operator === ts.SyntaxKind.BarBarToken || operator === ts.SyntaxKind.QuestionQuestionToken) {
      literals(node.left, out);
      if (!containsTranslation(node.left)) literals(node.right, out);
    }
  }
  return out;
}

function containsTranslation(node: ts.Node): boolean {
  if (isTranslation(node)) return true;
  if (ts.isBinaryExpression(node)) return containsTranslation(node.right);
  if (ts.isParenthesizedExpression(node)) return containsTranslation(node.expression);
  return false;
}

export function hardcodedText(file: string, source?: string): Finding[] {
  const sf = parse(file, source);
  const found: Finding[] = [];
  const add = (node: ts.Node) => literals(node).forEach(([at, value]) => {
    const text = NOTICE_KINDS.has(value) ? '' : words(value);
    if (text) found.push(finding(sf, at, text));
  });
  // A function often returns a code or a CSS class. Only a returned text that reads like a sentence counts.
  const sentences = (node: ts.Node) => literals(node).forEach(([at, value]) => {
    const text = words(value);
    if (/^[A-Z][a-z]+ .*[a-z]|[\u4e00-\u9fff]/.test(text)) found.push(finding(sf, at, text));
  });
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      const text = words(node.text);
      if (text) found.push(finding(sf, node, text));
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      const tag = ts.isJsxElement(node.parent) ? node.parent.openingElement.tagName.getText() : '';
      if (tag !== 'style') add(node.expression);
    } else if (ts.isJsxAttribute(node) && VISIBLE_ATTRIBUTES.has(node.name.getText()) && node.initializer) {
      add(ts.isJsxExpression(node.initializer) ? node.initializer.expression ?? node.initializer : node.initializer);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left) && VISIBLE_DOM.has(node.left.name.text)
      && node.left.expression.getText() !== 'style' && !/style$/i.test(node.left.expression.getText())) {
      add(node.right);
    } else if (ts.isCallExpression(node)) {
      const toast = ts.isPropertyAccessExpression(node.expression) && /toast$/i.test(node.expression.expression.getText());
      if (toast || VISIBLE_CALLS.test(calleeName(node))) node.arguments.forEach(add);
      // FormData, Headers and URLSearchParams have append(name, value) too.
      else if (/^(append|prepend)$/.test(calleeName(node))
        && !(node.arguments.length > 1 && ts.isStringLiteralLike(node.arguments[0]))) node.arguments.forEach(add);
      else if (calleeName(node) === 'setAttribute' && ts.isStringLiteralLike(node.arguments[0])
        && /^(title|placeholder|alt|aria-label)$/.test(node.arguments[0].text)) add(node.arguments[1]);
    } else if (ts.isReturnStatement(node) && node.expression) {
      sentences(node.expression);
    } else if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) {
      sentences(node.body);
    } else if (ts.isPropertyAssignment(node) && VISIBLE_PROPERTIES.has(node.name.getText().replace(/['"]/g, ''))) {
      add(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}
