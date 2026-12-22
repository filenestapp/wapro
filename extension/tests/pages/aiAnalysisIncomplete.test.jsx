import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/components/ContactSelector', () => ({ default: () => null }));
vi.mock('../../src/components/MarkdownRenderer', () => ({ default: ({ content }) => <div>{content}</div> }));

import AnalysisTab from '../../src/pages/AIAnalysis/components/AnalysisTab';

const show = (result) => render(
  <AnalysisTab t={(key) => key} contacts={[]} selectedContactIds={[]} prompts={[]} analysisResults={[{ markdownContent: 'text', ...result }]} />
);

describe('AI analysis result', () => {
  it('marks an incomplete report', () => {
    show({ status: 'incomplete' });
    expect(screen.getByRole('note').textContent).toBe('analysisIncompleteNotice');
    expect(screen.getByText('text')).toBeTruthy();
  });

  it('does not mark a complete report', () => {
    show({ status: 'completed' });
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByText('Invalid Date')).toBeNull();
  });
});
