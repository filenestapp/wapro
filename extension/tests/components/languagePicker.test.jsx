import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LanguageSelector, { InterfaceLanguageSelector } from '../../src/components/ui/LanguageSelector';
import { translations } from '../../src/i18n/translations';
import { LANGUAGES } from '../../src/config/languageConfig';

const changeLanguage = vi.fn();
vi.mock('../../src/hooks/useTranslation', () => ({
  useTranslation: () => ({ currentLanguage: 'zh', changeLanguage, t: key => translations.zh[key] }),
}));

describe('language picker', () => {
  it('escapes the form, searches by native and English names and isolates selection from the UI locale', () => {
    const onChange = vi.fn();
    const submit = vi.fn(event => event.preventDefault());
    const { container } = render(
      <form onSubmit={submit} style={{overflow: 'hidden'}}>
        <LanguageSelector value="en" onChange={onChange} />
        <InterfaceLanguageSelector />
      </form>
    );
    const trigger = screen.getByRole('button', { name: /English/ });
    expect(trigger.textContent).toBe('🇬🇧 EN');
    fireEvent.click(trigger);
    const input = screen.getByRole('combobox');
    expect(container.contains(input)).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(screen.getAllByRole('option')).toHaveLength(LANGUAGES.length);
    expect(screen.queryByText('中文 (中文)')).toBeNull();
    fireEvent.input(input, { target: { value: 'not found' } });
    expect(screen.getByRole('status').textContent).toBe('未找到语言');
    fireEvent.keyDown(input, {key: 'Enter'});
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.input(input, { target: { value: 'japanese' } });
    expect(screen.getByRole('option').textContent).toContain('日本語 (日语)');
    fireEvent.input(input, { target: { value: '法语' } });
    expect(screen.getByRole('option').textContent).toContain('Français (法语)');
    fireEvent.input(input, { target: { value: '日本語' } });
    fireEvent.keyDown(input, {key: 'Enter', isComposing: true});
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, {key: 'Enter'});
    expect(onChange).toHaveBeenCalledWith('ja');
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    expect(changeLanguage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /界面语言/ }));
    expect(screen.getAllByRole('option')).toHaveLength(Object.keys(translations).length);
    fireEvent.click(screen.getByText('English (英语)'));
    expect(changeLanguage).toHaveBeenCalledWith('en');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('supports custom choices, fallback flags, clearing, cancellation and teardown', () => {
    const onChange = vi.fn();
    const props = { value: 'eo', languages: LANGUAGES.slice(-2), onChange };
    const { rerender, unmount } = render(<LanguageSelector {...props} />);
    const trigger = screen.getByRole('button', { name: /Esperanto/ });
    expect(trigger.textContent).toBe('🌐 EO');
    fireEvent.click(trigger);
    expect(screen.getAllByRole('option')).toHaveLength(2);
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, {key: 'ArrowUp'});
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0].id);
    fireEvent.keyDown(input, {key: 'Escape'});
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: translations.zh.clearSelection }));
    expect(onChange).toHaveBeenCalledWith('');
    fireEvent.click(trigger);
    rerender(<LanguageSelector {...props} disabled />);
    expect(trigger.disabled).toBe(true);
    expect(screen.queryByRole('listbox')).toBeNull();
    rerender(<LanguageSelector {...props} clearable={false} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(trigger);
    unmount();
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
