import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import CampaignCard from '../../src/pages/StatsHistory/components/CampaignCard';

afterEach(cleanup);

const show = (campaign) => {
  const cancel = vi.fn();
  render(<CampaignCard campaign={{ id: 'c', name: 'Offer', contactIds: [], contactResults: [], ...campaign }} setSelectedCampaignForHistory={vi.fn()}
    onCancelScheduledCampaign={cancel} t={(key) => key} />);
  return cancel;
};

it('offers to cancel a campaign that another device sends, and says that it may go on there', () => {
  const cancel = show({ status: 'running' });
  fireEvent.click(screen.getByTitle('cancelCampaign'));
  expect(screen.getByText('cancelRunningCampaignMessage')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'cancel' }).at(-1));
  expect(cancel).toHaveBeenCalledExactlyOnceWith('c');
});

it('does not offer it for one that this device sends, or that is over', () => {
  show({ status: 'running', runId: 'here' });
  show({ status: 'completed' });
  expect(screen.queryByTitle('cancelCampaign')).toBeNull();
});
