const plain = (value: string) => value.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
const normalize = (value: string) => plain(value).trim();

// Some composer versions render emoji as images and each line as a
// paragraph. Read a detached copy without modifying the live editor.
function copiedText(editor: HTMLElement): string {
  const copy = editor.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('img[alt]').forEach(image => image.replaceWith(image.getAttribute('alt')!));
  // A final BR holds the caret. Keep earlier breaks and count each paragraph once.
  copy.querySelectorAll('p').forEach(line => {
    if (line.lastChild?.nodeName === 'BR') line.lastChild.remove();
    line.append('\n');
  });
  copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  // Between the paragraphs, not after the last one.
  return plain((copy.textContent ?? '').replace(copy.querySelector('p') ? /\n$/ : '', ''));
}

/** The text in a message box, with the spaces and line breaks at its ends. */
export const composerText = (editor: HTMLElement): string =>
  // innerText inserts its own paragraph spacing and omits image alt text.
  editor.innerText === undefined || editor.querySelector('p, img') ? copiedText(editor) : plain(editor.innerText);

export const matchesDraft = (editor: HTMLElement, reply: string): boolean =>
  [composerText(editor), copiedText(editor)].map(normalize).includes(normalize(reply));
