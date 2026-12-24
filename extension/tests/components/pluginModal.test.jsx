import React, { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import PluginModal from '../../src/pages/Plugins/components/PluginModal';

const actions = [
  { id: 'look', name: 'Find order', scope: 'team', kind: 'read', inputs: [] },
  { id: 'push', name: 'Add customer', scope: 'personal', kind: 'write', inputs: [] },
];

it('fills a card with a read action only and needs a name and an action', () => {
  const submit = vi.fn();
  const Form = () => {
    const [plugin, setPlugin] = useState({ name: 'CRM', icon: 'Puzzle', actionId: '', syncActionId: '', scope: 'all', position: 'below-name', enabled: true });
    return <PluginModal t={(key) => key} isOpen mode="create" plugin={plugin} setPlugin={setPlugin} onClose={() => {}} onSubmit={() => submit(plugin)} actions={actions} actionsProblem="" setShowIconPicker={() => {}} showToast={{}} />;
  };
  render(<Form />);
  const card = screen.getByLabelText(/^pluginAction/);
  const sync = screen.getByLabelText('pluginSyncAction');
  expect(within(card).queryByRole('option', { name: 'Add customer' })).toBeNull();
  expect(within(sync).getByRole('option', { name: 'Add customer' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'create' })).toBeDisabled();
  fireEvent.change(card, { target: { value: 'look' } });
  fireEvent.change(sync, { target: { value: 'push' } });
  fireEvent.click(screen.getByRole('button', { name: 'create' }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ actionId: 'look', syncActionId: 'push' }));
});
