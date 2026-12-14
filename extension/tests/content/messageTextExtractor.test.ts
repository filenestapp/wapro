import { describe, expect, it } from 'vitest';
import { MessageTextExtractor } from '../../content/services/chatMessage/utils/MessageTextExtractor';

describe('MessageTextExtractor quoted mention fallback', () => {
  it('extracts quoted message body from quoted-mention DOM', () => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <div>
        <span data-testid="selectable-text" dir="auto" class="quoted-mention _ao3e _aupe copyable-text">
          <strong class="_ao3e">ACTIVATION TICKET:</strong> SNK9787E
          Driver Name: SIM JOO KIAT
          Driver Phone: 96657819
        </span>
      </div>
    `;

    const text = MessageTextExtractor.getInstance().extractQuotedMentionText(wrapper);

    expect(text).toContain('ACTIVATION TICKET: SNK9787E');
    expect(text).toContain('Driver Name: SIM JOO KIAT');
    expect(text).toContain('Driver Phone: 96657819');
  });
});
