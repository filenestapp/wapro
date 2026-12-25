import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../src/i18n/translations';
import { setCurrentLanguage } from '../../src/i18n/currentLanguage';
import { campaignTitle, VALUE_LABELS, valueLabel } from '../../src/utils/valueLabels';
import { campaignFailure, errorText, failureText, isUnsure, shownError } from '../../src/utils/failureText';
import { formatDate, formatDateTime, formatNumber } from '../../src/utils/localFormat';
import { filesOf, PANEL_ENTRY, ROOT } from '../helpers/uiTextScan';
import { failureText as pageFailureText, flowFailureText } from '../../content/utils/failureText';

/**
 * A status or a type is stored in English. Fails when a person could read such a value:
 * the data model has a value without a text, or a page shows the value itself.
 */
type Texts = Record<string, Record<string, string>>;
const languages = translations as unknown as Texts;
const texts = (language: string) => (key: string, values: Record<string, unknown> = {}) =>
  String(languages[language][key] ?? key).replace(/\{(\w+)\}/g, (_match, name) => String(values[name]));

const parse = (file: string) => ts.createSourceFile(file, fs.readFileSync(path.join(ROOT, file), 'utf8'),
  ts.ScriptTarget.Latest, true, file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.TSX);

/** The values of `name?: 'a' | 'b'` in an interface of the data model. */
const valuesOf = (interfaceName: string, property: string): string[] => {
  const found: string[] = [];
  parse('src/types/whatsapp/database.ts').forEachChild((node) => {
    if (!ts.isInterfaceDeclaration(node) || node.name.text !== interfaceName) return;
    for (const member of node.members) {
      if (!ts.isPropertySignature(member) || member.name.getText() !== property || !member.type) continue;
      const types = ts.isUnionTypeNode(member.type) ? member.type.types : [member.type];
      found.push(...types.filter(ts.isLiteralTypeNode).map(type => type.literal).filter(ts.isStringLiteral).map(({ text }) => text));
    }
  });
  return found.sort();
};

it.each([
  ['campaignStatus', 'DbCampaign', 'status'],
  ['sendStatus', 'CampaignContactRecord', 'status'],
  ['ackStatus', 'CampaignContactRecord', 'ackStatus'],
  ['reportStatus', 'DbAIAnalysisReport', 'status'],
  ['promptType', 'DbAIPrompt', 'type'],
  ['mediaType', 'DbMedia', 'type'],
] as const)('%s has a text for each value of %s.%s', (kind, interfaceName, property) => {
  const values = valuesOf(interfaceName, property);
  expect(values.length).toBeGreaterThan(0);
  expect(Object.keys(VALUE_LABELS[kind]).sort()).toEqual(values);
});

it('has the text of each value in every language', () => {
  const keys = [...Object.values(VALUE_LABELS).flatMap(labels => Object.values(labels)), 'valueUnknown'];
  const missing = Object.keys(languages).flatMap(language =>
    keys.filter(key => !languages[language][key]).map(key => `${language}.${key}`));
  expect(missing).toEqual([]);
});

it('shows a value that is not known as "Unknown"', () => {
  expect(valueLabel('campaignStatus', 'archived', texts('zh'))).toBe('未知');
  expect(valueLabel('campaignStatus', undefined, texts('zh'))).toBe('未知');
  expect(valueLabel('campaignStatus', 'constructor', texts('zh'))).toBe('未知');
  expect(valueLabel('campaignStatus', 'completed', texts('zh'))).toBe('已完成');
});

it('shows the saved name of a CSV campaign in the language on the screen', () => {
  expect(campaignTitle({ name: 'CSV Campaign 25/12/2026 10:30' }, texts('zh'))).toBe('CSV 群发 25/12/2026 10:30');
  expect(campaignTitle({ name: 'My CSV Campaign list' }, texts('zh'))).toBe('My CSV Campaign list');
});

/** Properties whose values are words of the data model. */
const RAW = new Set(['status', 'ackStatus', 'type', 'callType', 'callOutcome', 'outcome', 'role', 'executionError', 'lastError', 'failureReason']);
/** <p>{item.status}</p>, <p>{t(item.status)}</p> and title={item.lastError} */
const shownValues = (file: string, source = parse(file)): string[] => {
  const found: string[] = [];
  const raw = (node?: ts.Expression): boolean => {
    if (!node) return false;
    if (ts.isPropertyAccessExpression(node)) return RAW.has(node.name.text);
    if (ts.isParenthesizedExpression(node)) return raw(node.expression);
    if (ts.isConditionalExpression(node)) return raw(node.whenTrue) || raw(node.whenFalse);
    if (ts.isBinaryExpression(node)) return raw(node.right) || (node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken && raw(node.left));
    if (ts.isTemplateExpression(node)) return node.templateSpans.some(({ expression }) => raw(expression));
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && callee.text === 't') return raw(node.arguments[0]);
      return ts.isPropertyAccessExpression(callee) && /^to(Upper|Lower)Case$/.test(callee.name.text) && raw(callee.expression);
    }
    return false;
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxExpression(node)) {
      const attribute = ts.isJsxAttribute(node.parent) ? node.parent.name.getText() : undefined;
      if ((!attribute || /^(title|label|alt|placeholder|aria-label)$/.test(attribute)) && raw(node.expression)) {
        found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.getText()}`);
      }
    }
    node.forEachChild(visit);
  };
  visit(source);
  return found;
};

const panelFiles = filesOf(PANEL_ENTRY).map(file => path.relative(ROOT, file).split(path.sep).join('/'));

it('shows no value of the data model itself', () => {
  expect(panelFiles.flatMap(file => shownValues(file))).toEqual([]);
});

it.each([
  ['<p>{campaign.status}</p>', 1],
  ['<p>{t(item.status)}</p>', 1],
  ['<p>{media.type.toUpperCase()}</p>', 1],
  ['<p title={item.lastError} />', 1],
  ["<p>{valueLabel('campaignStatus', campaign.status, t)}</p>", 0],
  ["<p>{campaign.status === 'paused' && t('paused')}</p>", 0],
  ['<input type={field.type} />', 0],
])('the search for shown values reads %s', (code, count) => {
  const source = ts.createSourceFile('sample.jsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  expect(shownValues('sample.jsx', source)).toHaveLength(count);
});

/** Dates that are not shown by the panel, or whose saved text other code compares. */
const OWN_DATES = new Set([
  'src/utils/functions.ts', // {date} and {time} of a message to a customer
  'src/pages/BulkMessage/hooks/useCsvOperations.js', // the saved name of a CSV campaign
  'src/services/aiChatService.ts', // for the AI
]);

it('writes dates and numbers in the language on the screen', () => {
  const ownLocale = /\.toLocale(Date|Time)?String\((\)|undefined|\[\]|'[a-z]{2}(-[A-Z]{2})?')|new Intl\.\w+Format\(\)\.format/;
  const found = panelFiles.filter(file => !OWN_DATES.has(file)).flatMap(file =>
    fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n')
      .map((line, index) => ({ line: line.trim(), at: `${file}:${index + 1}` }))
      .filter(({ line }) => ownLocale.test(line) && !/^(\/\/|\*)|debugLogger/.test(line))
      .map(({ line, at }) => `${at} ${line}`));
  // Prices are always in US dollars.
  expect(found.filter(line => !line.includes('(cents / 100)'))).toEqual([]);
});

describe('dates and numbers', () => {
  afterEach(() => vi.unstubAllGlobals());
  const day = new Date(2026, 11, 25, 15, 5);

  it('follow the language of the panel, not the one of the browser', () => {
    vi.stubGlobal('navigator', { language: 'en-GB', languages: ['en-GB', 'en'] });
    setCurrentLanguage('zh');
    expect(formatDate(day)).toBe('2026/12/25');
    expect(formatDateTime(day)).toBe('2026/12/25 15:05');
    expect(formatDate(day, { month: 'short', day: 'numeric' })).toBe('12月25日');
    setCurrentLanguage('es');
    expect(formatDate(day)).toBe('25/12/2026');
  });

  it('keep the region of the browser in the same language', () => {
    vi.stubGlobal('navigator', { language: 'en-GB', languages: ['en-GB', 'en'] });
    setCurrentLanguage('en');
    expect(formatDate(day)).toBe('25/12/2026');
    vi.stubGlobal('navigator', { language: 'en-US', languages: ['en-US'] });
    expect(formatDate(day)).toBe('12/25/2026');
    expect(formatNumber(12345)).toBe('12,345');
  });

  it('are empty for a date that is not valid', () => {
    expect(formatDateTime('')).toBe('');
    expect(formatDate(null)).toBe('');
    expect(formatDate(undefined)).toBe('');
  });
});

describe('reasons of failures', () => {
  const zh = texts('zh');

  it.each([
    ['Contact not found', '未找到联系人'],
    ['Workflow not found: 7', '找不到自动流程'],
    ['Execution did not complete', '执行中断，没有完成'],
    ['Failed to send message to 2 contact(s): 1@c.us: Contact not found; 2@c.us: Skipped blocked contact', '有 2 个联系人没有发送成功：1 (未找到联系人)、2 (已跳过：联系人已被拉黑)'],
    ['Invalid workflow graph (step 2, 4): Delay node a requires a positive duration; Message node b requires a template or custom message', '自动流程第 2, 4 步的设置有误'],
    ['Invalid workflow graph: Workflow must have exactly one End node', '自动流程的步骤设置有误'],
    ['Todo execution stopped because the workspace database changed', '账号或工作空间已切换，操作已停止'],
    ['The workspace or account changed while the shared to-dos were applied', '账号或工作空间已切换，操作已停止'],
    ['CSV rows do not match campaign recipients', 'CSV 数据和这次群发对不上'],
    ['HTTP error! status: 500', '服务器出错'],
    ['Failed to fetch media: 404', '无法读取图片或文件'],
    ['Tag "VIP" already exists', '已经有同名的标签'],
    ['Something WhatsApp says', 'Something WhatsApp says'],
  ])('translates %s', (reason, expected) => {
    expect(failureText(reason, zh)).toBe(expected);
  });

  // The message may have been sent, so a person who repeats it could send it twice.
  it.each(['WhatsApp request timeout', "WA Pro method 'sendListMessage' timed out after 120 seconds", 'SEND_LIST response timeout',
    'The connection was interrupted. The request may have been completed.', 'Failed to fetch', 'ERROR_NETWORK', 'Message send no result'])('does not call a run without an answer failed: %s', (reason) => {
    expect(isUnsure(reason)).toBe(true);
    expect(failureText(reason, zh)).toBe('没有及时收到结果，可能已经执行。请先检查，再决定是否重新运行');
    expect(flowFailureText('自动流程执行失败', `-1:${reason}`, key => key)).toBe('failUnsure');
  });

  it.each([
    ['Execution did not complete', '执行中断，没有完成'],
    ['Todo execution stopped because the workspace database changed', '账号或工作空间已切换，操作已停止'],
    ['Workflow stopped because the session or workspace changed', '账号或工作空间已切换，操作已停止'],
  ])('is not sure about a run that was interrupted: %s', (reason, expected) => {
    expect(isUnsure(reason)).toBe(true);
    expect(failureText(reason, zh)).toBe(expected);
  });

  it('does not call a campaign failed without an answer', () => {
    expect(campaignFailure('WhatsApp request timeout', zh)).toEqual({ title: '结果未确认', message: '没有及时收到结果，可能已经执行。请先检查，再决定是否重新运行' });
    expect(campaignFailure('Campaign has no sendable content', zh)).toEqual({ title: '群发失败', message: '群发失败：消息内容为空' });
    expect(campaignFailure(undefined, zh).message).toBe('群发失败：未知错误');
  });

  it('separates the contacts without an answer from the ones that failed', () => {
    const reason = 'Failed to send message to 3 contact(s): 1@c.us: Contact not found; 2_c.us: WhatsApp request timeout; 3@g.us: Odd; text';
    expect(isUnsure(reason)).toBe(true);
    expect(failureText(reason, zh, id => ({ '1@c.us': '小明', '2_c.us': '李华' })[id] ?? id)).toBe(
      '有 2 个联系人没有发送成功：小明 (未找到联系人)、3@g.us (Odd; text)\n有 1 个联系人没有确认结果：李华。请先查看聊天，再决定是否重新发送');
    expect(isUnsure('Failed to send message to 1 contact(s): 1@c.us: Contact not found')).toBe(false);
  });

  it('may tell to try again when nothing was sent', () => {
    expect(errorText(new Error('Request timed out'), zh, '')).toBe('等待超时，请重试');
    expect(pageFailureText(new Error('Desktop screenshot capture timed out'), key => key)).toBe('failTimeout');
  });

  it('names the failure of a flow and its step', () => {
    const t = (key: string) => ({ failFlowStep: '第 {0} 步' })[key] ?? key;
    expect(flowFailureText('失败', 'Invalid workflow graph (step 2): Delay node a requires a positive duration', t)).toBe('失败: 第 2 步');
    expect(flowFailureText('失败', 'Iframe not available for API proxy', t)).toBe('失败: failPanelGone');
  });

  // A flow also answers with texts of the panel, such as the warning not to run it again.
  // These say the same as the text that replaces them.
  const SAME = new Set(['User cancelled', 'Unknown error', 'Contact not found', 'Invalid Phone Number', 'Tag not found', 'Load failed']);
  it.each(Object.keys(languages))('keeps the texts of the panel in %s', (language) => {
    const changed = Object.entries(languages[language]).filter(([, text]) => typeof text === 'string' && text && !SAME.has(text))
      .filter(([, text]) => failureText(text, () => '#') !== text || pageFailureText(text, () => '#') !== text)
      .map(([key, text]) => `${key}: ${text}`);
    expect(changed).toEqual([]);
  });

  it('shows no message for developers', () => {
    expect(errorText(new TypeError('x is undefined'), zh, '导入失败')).toBe('导入失败');
    expect(errorText(undefined, zh, '导入失败')).toBe('导入失败');
    expect(errorText(shownError('没有可导出的回复'), zh, '导入失败')).toBe('没有可导出的回复');
    expect(errorText(Object.assign(new Error('额度不足'), { name: 'APIError' }), zh, '导入失败')).toBe('额度不足');
  });

  it('translates the ones of the WhatsApp page', () => {
    const t = (key: string) => key;
    expect(pageFailureText(new Error('Extension context invalidated.'), t)).toBe('failReload');
    expect(pageFailureText('-1:Request timeout', t)).toBe('failTimeout');
    expect(pageFailureText('-1:额度不足', t)).toBe('额度不足');
    expect(pageFailureText('Failed to fetch media: 404', t)).not.toBe('failConnection');
    expect(pageFailureText('The connection was interrupted. The request may have been completed.', t)).toBe('failUnsure');
    expect(pageFailureText(undefined, t)).toBe('unknownError');
  });
});
