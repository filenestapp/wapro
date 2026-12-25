import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TranslationProvider, useTranslation } from '../../src/hooks/useTranslation';
import { browserLanguage, setCurrentLanguage } from '../../src/i18n/currentLanguage';
import { translations } from '../../src/i18n/translations';
import { settingService } from '../../src/services/settingService';
import * as database from '../../src/utils/database';
import { t } from '../../src/utils/translation';
import { sendFailureText } from '../../src/utils/sendFailureText';
import { validateWorkflowGraph } from '../../src/pages/Workflows/utils/workflowGraph';

const Page = () => {
  const { t: pageText, changeLanguage } = useTranslation();
  return <button onClick={() => changeLanguage('pt')}>{pageText('save')} / {t('save')}</button>;
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setCurrentLanguage('en');
});

describe('language of services and shared components', () => {
  it('follows the saved language and a change without a reload', async () => {
    vi.spyOn(database, 'getCurrentDatabase').mockReturnValue({});
    vi.spyOn(settingService, 'getSetting').mockResolvedValue('es');
    vi.spyOn(settingService, 'setSetting').mockResolvedValue(undefined);
    await act(async () => { render(<TranslationProvider><Page /></TranslationProvider>); });
    expect(screen.getByRole('button')).toHaveTextContent(`${translations.es.save} / ${translations.es.save}`);
    await act(async () => { screen.getByRole('button').click(); });
    expect(screen.getByRole('button')).toHaveTextContent(`${translations.pt.save} / ${translations.pt.save}`);
  });

  it.each([['zh-CN', 'zh'], ['pt-BR', 'pt'], ['fr-FR', 'en']])('starts a browser in %s with %s', (browser, expected) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
    expect(browserLanguage()).toBe(expected);
  });
});

describe('texts that are stored in English', () => {
  const zh = (key, variables = {}) => {
    setCurrentLanguage('zh');
    return t(key, variables);
  };

  it('translates the known reasons of a failed send and keeps the others', () => {
    expect(sendFailureText('Skipped blocked contact', zh)).toBe(translations.zh.sendFailBlocked);
    expect(sendFailureText('Failed to send text message to Ann', zh)).toBe(translations.zh.sendFailText);
    expect(sendFailureText('Message send failed', zh)).toBe(translations.zh.sendFailOther);
    expect(sendFailureText('File message send failed', zh)).toBe(translations.zh.sendFailFile);
    expect(sendFailureText('Reaction send failed', zh)).toBe(translations.zh.sendFailOther);
    expect(sendFailureText('WAPro is not ready', zh)).toBe(translations.zh.sendFailNotReady);
    expect(sendFailureText('No LID for user', zh)).toBe('No LID for user');
    expect(sendFailureText(undefined, zh)).toBeUndefined();
  });

  it('explains the errors of a flow with the name of the step', () => {
    const graph = {
      nodes: [{ id: 'start', type: 'start' }, { id: 'delay_1', type: 'delay', data: { duration: 0 } }, { id: 'end', type: 'end' }],
      edges: [{ id: 'a', source: 'start', target: 'delay_1' }, { id: 'b', source: 'delay_1', target: 'end' }],
    };
    expect(validateWorkflowGraph(graph).errors).toEqual(['Delay node delay_1 requires a positive duration']);
    expect(validateWorkflowGraph(graph, zh).errors).toEqual([
      translations.zh.graphNeedsDuration.replace('{node}', `2. ${translations.zh.workflowNodeDelay}`),
    ]);
  });

  it('tells two steps of the same type apart', () => {
    const delay = id => ({ id, type: 'delay', data: { duration: 0 } });
    const graph = {
      nodes: [{ id: 'start', type: 'start' }, delay('a'), delay('b'), { id: 'end', type: 'end' }, delay('loose')],
      edges: [['start', 'b'], ['b', 'a'], ['a', 'end']].map(([source, target]) => ({ id: source, source, target })),
    };
    const { errors } = validateWorkflowGraph(graph, zh);
    expect(new Set(errors).size).toBe(4);
    expect(errors.map(text => text.match(/\d/)[0])).toEqual(['5', '3', '2', '5']);
  });

  it('shows a given default text for an unknown key, also an empty one', () => {
    expect(t('actionHint_Welcome flow', {}, '')).toBe('');
    expect(t('actionHint_Welcome flow', {}, 'Says hello')).toBe('Says hello');
    expect(t('actionHint_Welcome flow')).toBe('actionHint_Welcome flow');
  });
});
