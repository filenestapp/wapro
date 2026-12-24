import { afterEach, expect, it, vi } from 'vitest';
import { handleSmartReply } from '../../content/handle/handleSmaryReply';
import { TranslateService } from '../../content/services/TranslateService';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

it('shows the text of the AI as plain text and inserts it unchanged', async () => {
  const text = (name: string) => `${name} <img src=x> "a" 'b' &quot; &amp;`;
  vi.spyOn(TranslateService.getInstance(), 'generateSmartReplies').mockResolvedValue({
    success: true,
    data: {
      data: {
        summarize: text('summary'),
        questions: [text('question')],
        todos: [{ date: text('date'), content: text('todo'), done: false }],
        replies: [{ type: text('type'), en: text('en'), nativeLanguage: text('native') }],
      },
    },
  } as any);
  const setInputText = vi.fn();

  await handleSmartReply({ setInputText }, document.createElement('button'), '111@c.us');

  const popup = document.querySelector('.sr-container')!;
  expect(popup.querySelector('img')).toBeNull();
  for (const name of ['summary', 'question', 'date', 'todo', 'type', 'en', 'native']) {
    expect(popup.textContent).toContain(text(name));
  }
  popup.querySelector<HTMLElement>('#sr-replies-en .reply-item')!.click();
  expect(setInputText).toHaveBeenCalledWith(text('en'), '111@c.us');
});
