import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { expect, it, vi } from 'vitest';
import FlowEditor from '../../src/pages/Workflows/components/FlowEditor';

const t = (key, vars) => (vars ? `${key} ${Object.values(vars).join()}` : key);
let form;
const Editor = ({ tags }) => {
  const [state, setState] = useState({ name: 'Flow', actionType: 'message', customMessage: 'Hi', contactFilters: { selectedTags: [], selectedLabels: ['3'] } });
  form = state;
  return <FlowEditor mode="edit" form={state} setForm={setState} canUpdate integrationsAllowed workflows={[]} messageTemplates={[]} tags={tags} actions={[]}
    onOpenChart={vi.fn()} onSave={vi.fn()} onDelete={vi.fn()} onClose={vi.fn()} t={t} />;
};
const click = name => fireEvent.click(screen.getByRole('button', { name }));

it('a flow that chose by label never reaches everybody unless the person says so', () => {
  render(<Editor tags={['VIP']} />);
  expect(screen.getByText('fpOldLabels')).toBeVisible();
  fireEvent.click(screen.getByRole('radio', { name: /fpTypeWebhook/ }));
  fireEvent.click(screen.getByRole('radio', { name: /fpTypeMessage/ }));
  expect(screen.getByText('fpOldLabels')).toBeVisible();
  click('VIP');
  expect(form.contactFilters.selectedTags).toEqual(['VIP']);
  expect(screen.getByText('fpAudienceNow fpWhoSome fpWhoTagged VIP')).toBeVisible();
  fireEvent.click(screen.getByRole('radio', { name: /fpTypeWebhook/ }));
  fireEvent.click(screen.getByRole('radio', { name: /fpTypeMessage/ }));
  expect(screen.queryByText('fpEveryoneWarning')).toBeNull();
  expect(form.contactFilters.selectedTags).toEqual(['VIP']);
  click('VIP');
  expect(screen.getByText('fpOldLabels')).toBeVisible();
  expect(screen.queryByText('fpEveryoneWarning')).toBeNull();
  click('fpNotByTag');
  expect(screen.getByText('fpEveryoneWarning')).toBeVisible();
  // Afterwards it is a flow like any other.
  click('VIP');
  click('VIP');
  expect(screen.getByText('fpEveryoneWarning')).toBeVisible();
});

it('says what can be done when there are no tags', () => {
  render(<Editor tags={[]} />);
  expect(screen.getByText('fpOldLabelsNoTags')).toBeVisible();
  expect(screen.getByRole('button', { name: 'fpNotByTag' })).toBeEnabled();
});
