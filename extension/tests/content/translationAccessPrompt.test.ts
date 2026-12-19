import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleTranslate } from '../../content/handle/handleTranslate';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { TranslateService } from '../../content/services/TranslateService';
import { TranslationCacheService } from '../../content/services/TranslationCacheService';
import { toast } from '../../content/utils/toastUtils';

describe('draft translation errors', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it.each([401, 402, 429])('does not duplicate a panel prompt or replace a draft on %i', async code => {
    document.body.innerHTML = '<footer><div contenteditable="true" role="textbox"></div><button>Translate</button></footer>';
    const editor = document.querySelector('div')!;
    editor.innerText = 'unsent text';
    const button = document.querySelector('button')!;
    const wa = { setInputText: vi.fn(), sendMessage: vi.fn() };
    const error = vi.spyOn(toast, 'error').mockImplementation(() => {});
    vi.spyOn(TranslateService.getInstance(), 'getFormattedChatContext').mockResolvedValue([]);
    vi.spyOn(TranslationCacheService.getInstance(), 'getCachedTranslation').mockResolvedValue(null);
    const proxy = vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockResolvedValue({
      type: 'API_RESPONSE', payload: { code, message: '', accessPromptShown: true },
    });
    await handleTranslate(wa, button, 'example', 'en');
    expect(proxy).toHaveBeenCalledOnce();
    expect(editor.innerText).toBe('unsent text');
    expect(error).not.toHaveBeenCalled();
    expect(wa.setInputText).not.toHaveBeenCalled();
    expect(wa.sendMessage).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });
});
