import React from 'react';
import { debugLogger } from '../../utils/debug';
import { usePrompt } from '../../hooks/usePrompt';
import Prompt from './Prompt';

const PromptDemo = () => {
  const { prompt, confirm, alert, input, danger } = usePrompt();

  const handleConfirmTest = async () => {
    try {
      await confirm('Delete Item', 'Are you sure you want to delete this item?');
      debugLogger.log('User confirmed');
    } catch (error) {
      debugLogger.log('User cancelled');
    }
  };

  const handleAlertTest = async () => {
    try {
      await alert('Success', 'Operation completed successfully!', { variant: 'info' });
      debugLogger.log('Alert closed');
    } catch (error) {
      debugLogger.log('Alert dismissed');
    }
  };

  const handleInputTest = async () => {
    try {
      const result = await input('Enter Name', 'Please enter your name:', {
        placeholder: 'Your name',
        required: true,
        maxLength: 50
      });
      debugLogger.log('User entered:', result);
    } catch (error) {
      debugLogger.log('User cancelled input');
    }
  };

  const handleDangerTest = async () => {
    try {
      await danger('Danger Zone', 'This action cannot be undone!');
      debugLogger.log('User confirmed dangerous action');
    } catch (error) {
      debugLogger.log('User cancelled dangerous action');
    }
  };

  return (
    <div className="p-6 space-y-4">
      <h2 className="text-2xl font-bold mb-4">Prompt Component Demo</h2>
      
      <div className="space-x-4">
        <button onClick={handleConfirmTest} className="btn-primary">
          Test Confirm
        </button>
        <button onClick={handleAlertTest} className="btn-secondary">
          Test Alert
        </button>
        <button onClick={handleInputTest} className="btn-primary">
          Test Input
        </button>
        <button onClick={handleDangerTest} className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded">
          Test Danger
        </button>
      </div>

      <Prompt
        isOpen={prompt.isOpen}
        onClose={prompt.onCancel}
        onConfirm={prompt.onConfirm}
        onCancel={prompt.onCancel}
        title={prompt.title}
        message={prompt.message}
        type={prompt.type}
        confirmText={prompt.confirmText}
        cancelText={prompt.cancelText}
        placeholder={prompt.placeholder}
        defaultValue={prompt.defaultValue}
        inputType={prompt.inputType}
        required={prompt.required}
        maxLength={prompt.maxLength}
        validation={prompt.validation}
        variant={prompt.variant}
      />
    </div>
  );
};

export default PromptDemo;