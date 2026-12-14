import { describe, it, expect } from 'vitest'
import { createWorkflowNodeContext } from '../../src/services/workflowExecutionContext.js'

describe('createWorkflowNodeContext', () => {
  const baseContext = {
    chatId: '6581885730@c.us',
    incomingMessage: { body: 'hello' },
    timestamp: 1777966221194,
  }

  const previousNode = {
    id: 'webhook_1',
    type: 'webhook',
    data: { label: 'Extract Data' },
  }

  const currentNode = {
    id: 'confirm_1',
    type: 'confirm',
    data: { label: 'Review Data' },
  }

  const previousResult = {
    code: 0,
    message: 'ok',
    data: { plate: 'SNF5717G', phone: '87665144' },
  }

  it('preserves base context fields', () => {
    const ctx = createWorkflowNodeContext(baseContext, currentNode, previousResult, previousNode)
    expect(ctx.chatId).toBe(baseContext.chatId)
    expect(ctx.incomingMessage).toEqual(baseContext.incomingMessage)
    expect(ctx.timestamp).toBe(baseContext.timestamp)
  })

  it('includes previousNodeResult', () => {
    const ctx = createWorkflowNodeContext(baseContext, currentNode, previousResult, previousNode)
    expect(ctx.previousNodeResult).toEqual(previousResult)
  })

  it('maps previousNode to workflowGraph.previousNode', () => {
    const ctx = createWorkflowNodeContext(baseContext, currentNode, previousResult, previousNode)
    expect(ctx.workflowGraph.previousNode).toEqual({
      id: 'webhook_1',
      type: 'webhook',
      label: 'Extract Data',
    })
  })

  it('maps currentNode to workflowGraph.currentNode', () => {
    const ctx = createWorkflowNodeContext(baseContext, currentNode, previousResult, previousNode)
    expect(ctx.workflowGraph.currentNode).toEqual({
      id: 'confirm_1',
      type: 'confirm',
      label: 'Review Data',
    })
  })

  it('handles node without data.label', () => {
    const nodeNoLabel = { id: 'node_1', type: 'action', data: {} }
    const ctx = createWorkflowNodeContext(baseContext, nodeNoLabel, previousResult, previousNode)
    expect(ctx.workflowGraph.currentNode.label).toBe('')
  })

  it('handles node without data', () => {
    const nodeNoData = { id: 'node_1', type: 'action' }
    const ctx = createWorkflowNodeContext(baseContext, nodeNoData as any, previousResult, previousNode)
    expect(ctx.workflowGraph.currentNode.id).toBe('node_1')
  })
})
