import { describe, expect, it } from 'vitest';
import { resolveCallLogParticipants } from '../../src/utils/callLogDirection';

describe('resolveCallLogParticipants', () => {
  it('uses id.fromMe and id.remote for outgoing display direction', () => {
    const result = resolveCallLogParticipants({
      id: {
        fromMe: true,
        remote: '6580844907@c.us',
      },
      fromMe: false,
      remote: 'wrong-remote@c.us',
      from: 'wrong-from@c.us',
      to: 'wrong-to@c.us',
    });

    expect(result).toEqual({
      direction: 'outgoing',
      remoteId: '6580844907@c.us',
      fromId: '',
      toId: '6580844907@c.us',
      fromIsSelf: true,
      toIsSelf: false,
    });
  });

  it('uses id.fromMe and id.remote for incoming display direction', () => {
    const result = resolveCallLogParticipants({
      id: {
        fromMe: false,
        remote: '6580844907@c.us',
      },
      fromMe: true,
      from: 'wrong-from@c.us',
      to: 'wrong-to@c.us',
    });

    expect(result).toEqual({
      direction: 'incoming',
      remoteId: '6580844907@c.us',
      fromId: '6580844907@c.us',
      toId: '',
      fromIsSelf: false,
      toIsSelf: true,
    });
  });

  it('falls back to top-level fromMe and remote when id object is not available', () => {
    const result = resolveCallLogParticipants({
      fromMe: true,
      remote: {
        user: '6580844907',
        server: 'c.us',
      },
      from: 'wrong-from@c.us',
      to: 'wrong-to@c.us',
    });

    expect(result.direction).toBe('outgoing');
    expect(result.remoteId).toBe('6580844907@c.us');
    expect(result.fromIsSelf).toBe(true);
    expect(result.toId).toBe('6580844907@c.us');
  });
});
