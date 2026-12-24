/** Everything an action can send, in the order it is shown. */
export const INPUT_NAMES = [
  'contact.id', 'contact.phone', 'contact.name', 'contact.email', 'contact.tags', 'contact.isGroup',
  'message.id', 'message.text', 'message.at', 'message.fromMe',
  'chat.messages',
  'sender.id', 'sender.name',
  'user.id', 'user.name',
];

export const inputLabel = (name, t) => (INPUT_NAMES.includes(name) ? t(`cnInput_${name.replace('.', '_')}`) : name);

/** The values an action sends, in plain words. */
export const describeInputs = (inputs, t) => (inputs || []).map((name) => inputLabel(name, t)).join(', ');

export const sendsMessages = (action) => Boolean(action?.inputs?.includes('chat.messages'));
