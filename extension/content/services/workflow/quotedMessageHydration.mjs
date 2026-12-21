/** @param {Pick<Console, "warn">} [logger] */
export async function hydrateWorkflowIncomingQuotedMessage(context, getMessageById, logger = console) {
  const incomingMessage = context?.incomingMessage;
  if (!incomingMessage || typeof incomingMessage !== 'object') {
    return context;
  }
  if (!incomingMessage.quotedMsgId || incomingMessage.quotedMsg) {
    return context;
  }

  const quotedMsg = await getMessageById(incomingMessage.quotedMsgId);
  if (!quotedMsg) {
    logger?.warn?.('[Workflow] quoted message not found before workflow execution', {
      messageId: incomingMessage.id,
      quotedMsgId: incomingMessage.quotedMsgId,
    });
    return context;
  }

  return {
    ...context,
    incomingMessage: {
      ...incomingMessage,
      quotedMsg,
    },
  };
}
