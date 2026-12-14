/**
 * Unified Icon Configuration
 * Central place for all icon mappings used across the application
 */
import {
  Zap,
  Copy,
  Languages,
  FileText,
  Mail,
  MessageSquare,
  Bot,
  Settings,
  CheckSquare,
  Contact as ContactIcon,
  ListTodo,
  CircleDollarSign,
  Plus,
  Workflow,
  Ban,
  CalendarDays,
  Camera,
  Video,
  AlarmClock,
  Mic,
  Book,
  Puzzle,
  PieChart,
  Pencil,
  Database,
} from 'lucide-react';

/**
 * Icon component mapping
 * Maps icon names (string) to their Lucide React components
 */
export const ICON_MAP_CONFIG = {
  Zap,
  Copy,
  Languages,
  FileText,
  Mail,
  MessageSquare,
  Bot,
  Settings,
  CheckSquare,
  ContactIcon,
  ListTodo,
  CircleDollarSign,
  Plus,
  Workflow,
  Ban,
  CalendarDays,
  Camera,
  Video,
  AlarmClock,
  Mic,
  Book,
  Puzzle,
  PieChart,
  Pencil,
  Database,
};

/**
 * Available icons for selection in IconPicker
 * Array of icon objects with name and component
 */
export const AVAILABLE_ICONS = [
  { name: 'Zap', component: Zap, description: 'Lightning bolt' },
  { name: 'Copy', component: Copy, description: 'Copy text' },
  { name: 'Languages', component: Languages, description: 'Translation' },
  { name: 'FileText', component: FileText, description: 'Document/Text' },
  { name: 'Mail', component: Mail, description: 'Email' },
  { name: 'MessageSquare', component: MessageSquare, description: 'Message' },
  { name: 'Bot', component: Bot, description: 'AI/Bot' },
  { name: 'Settings', component: Settings, description: 'Settings' },
  { name: 'CheckSquare', component: CheckSquare, description: 'Checkbox' },
  { name: 'ContactIcon', component: ContactIcon, description: 'Contact' },
  { name: 'ListTodo', component: ListTodo, description: 'Todo list' },
  { name: 'CircleDollarSign', component: CircleDollarSign, description: 'Money/Quotation' },
  { name: 'Plus', component: Plus, description: 'Add/Create' },
  { name: 'Workflow', component: Workflow, description: 'Workflow' },
  { name: 'CalendarDays', component: CalendarDays, description: 'Calendar' },
  { name: 'Camera', component: Camera, description: 'Camera' },
  { name: 'Video', component: Video, description: 'Video' },
  { name: 'AlarmClock', component: AlarmClock, description: 'Alarm/Timer' },
  { name: 'Mic', component: Mic, description: 'Microphone' },
  { name: 'Book', component: Book, description: 'Book/Knowledge' },
  { name: 'Puzzle', component: Puzzle, description: 'Puzzle' },
  { name: 'PieChart', component: PieChart, description: 'Pie chart' },
  { name: 'Pencil', component: Pencil, description: 'Pencil' },
  { name: 'Database', component: Database, description: 'Database' },
];

/**
 * Get icon component by name
 * @param {string} iconName - Name of the icon
 * @returns {React.ComponentType|null} - Icon component or null if not found
 */
export const getIconComponent = (iconName) => {
  if (!iconName) return null;
  return ICON_MAP_CONFIG[iconName] || null;
};

/**
 * Get icon component with fallback to Settings icon
 * @param {string} iconName - Name of the icon
 * @returns {React.ComponentType} - Icon component or Settings icon as fallback
 */
export const getIcon = (iconName) => {
  return getIconComponent(iconName) || ICON_MAP_CONFIG.Settings;
};

/**
 * Check if an icon name exists in the icon map
 * @param {string} iconName - Name of the icon
 * @returns {boolean} - True if icon exists, false otherwise
 */
export const iconExists = (iconName) => {
  return iconName && ICON_MAP_CONFIG.hasOwnProperty(iconName);
};

/**
 * Get all available icon names
 * @returns {string[]} - Array of icon names
 */
export const getAllIconNames = () => {
  return Object.keys(ICON_MAP_CONFIG);
};

export default {
  ICON_MAP_CONFIG,
  AVAILABLE_ICONS,
  getIconComponent,
  getIcon,
  iconExists,
  getAllIconNames,
};
