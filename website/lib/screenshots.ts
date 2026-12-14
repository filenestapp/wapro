export interface FeatureScreenshot {
  src: string;
  alt: string;
  title: string;
  description: string;
}

// Feature Screenshots Configuration
export const featureScreenshots: Record<string, FeatureScreenshot[]> = {
  dashboard: [
    {
      src: '/screenshot/dashboard.png',
      alt: 'Dashboard showing statistics and overview',
      title: 'Dashboard Overview',
      description: 'Comprehensive statistics and insights at a glance',
    },
  ],

  contacts: [
    {
      src: '/screenshot/contacts.png',
      alt: 'Contact management interface',
      title: 'Contact Management',
      description: 'Organize and manage your WhatsApp contacts efficiently',
    },
  ],

  bulkMessage: [
    {
      src: '/screenshot/bulkMessage.png',
      alt: 'Bulk messaging feature',
      title: 'Bulk Messaging',
      description: 'Send personalized messages to multiple contacts at once',
    },
  ],

  messageTemplate: [
    {
      src: '/screenshot/message_template.png',
      alt: 'Message template management',
      title: 'Message Templates',
      description: 'Create and manage reusable message templates',
    },
  ],

  knowledgeBase: [
    {
      src: '/screenshot/knowledge_base.png',
      alt: 'Knowledge base interface',
      title: 'Knowledge Base',
      description: 'Quick access to saved responses and information',
    },
  ],

  workflows: [
    {
      src: '/screenshot/workflows.png',
      alt: 'Workflow automation',
      title: 'Workflow Automation',
      description: 'Automate repetitive tasks with custom workflows',
    },
  ],

  todoList: [
    {
      src: '/screenshot/todo_list.png',
      alt: 'Todo list management',
      title: 'Todo List',
      description: 'Track and manage your tasks efficiently',
    },
  ],

  translate: [
    {
      src: '/screenshot/translate.png',
      alt: 'Translation feature',
      title: 'Real-time Translation',
      description: 'Communicate across languages seamlessly',
    },
  ],

  aiAnalysis: [
    {
      src: '/screenshot/ai_analysis.png',
      alt: 'AI analysis feature',
      title: 'AI-Powered Analysis',
      description: 'Get intelligent insights from your conversations',
    },
  ],

  mediaLibrary: [
    {
      src: '/screenshot/media_library.png',
      alt: 'Media library management',
      title: 'Media Library',
      description: 'Organize and manage your media files efficiently',
    },
  ],

  callLog: [
    {
      src: '/screenshot/call_log.png',
      alt: 'Call log tracking',
      title: 'Call Logs',
      description: 'Track and manage your WhatsApp call history',
    },
  ],

  stats: [
    {
      src: '/screenshot/stats.png',
      alt: 'Statistics and analytics',
      title: 'Advanced Analytics',
      description: 'Detailed statistics and performance metrics',
    },
  ],

  smartButton: [
    {
      src: '/screenshot/smart_button.png',
      alt: 'Smart quick actions',
      title: 'Smart Quick Actions',
      description: 'Access frequently used features with one click',
    },
  ],
};

// Get all screenshots for a feature
export function getFeatureScreenshots(featureKey: string): FeatureScreenshot[] {
  return featureScreenshots[featureKey] || [];
}

// Get all screenshot categories
export function getAllScreenshotCategories(): string[] {
  return Object.keys(featureScreenshots);
}

// Get all screenshots as a flat array
export function getAllScreenshots(): FeatureScreenshot[] {
  return Object.values(featureScreenshots).flat();
}
