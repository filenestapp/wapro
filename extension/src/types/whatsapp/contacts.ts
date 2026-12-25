export interface ContactId {
  server: string;
  user: string;
  _serialized: string;
}

export interface ContactModel {
  id: ContactId;
  name?: string;
  formattedPhone?: string;
  pushname?: string;
  displayName?: string;
  shortName?: string;
  isMe?: boolean;
  isUser?: boolean;
  isGroup?: boolean;
  profilePicThumbObj?: {
    eurl: string;
    id: string;
    img: string;
    imgFull: string;
    raw: string;
    tag: string;
  };
  statusMute?: boolean;
  labels?: string[];
  formattedName?: string;
  status?: any;
  verifiedLevel?: any;
  verifiedName?: any;
  isMyContact?: boolean;
  isWaContact?: boolean;
  isBusiness?: boolean;
  isEnterprise?: boolean;
  isContactBlocked?: boolean;
  businessProfile?: any;
  lastSeen?: any;
  notifyName?: string;
  phoneNumber?:any;
}

export interface CustomData {
  email?: string;
  customTags?: string[];
  notes?: string;
  linkId?: string;
  language?: string;
  lastMessage?: any;
  lastMessageTimestamp?: number;
  functions?: any[];
  birthday?: string;
  lastSyncMessageId?: string;
  lastSyncMessageTimestamp?: number;
  lastProfilePictureUpdate?: number;
  lastSyncedMessageId?: string;
  lastSyncedMessageTimestamp?: number;
  lastSyncedCloudMessageId?: string;
  lastSyncedCloudMessageTimestamp?: number;
  profilePicThumb?: string; // Store profile picture URL in customData for reliable updates
  lastStatsMessageId?: string; // Last message ID processed for statistics
  ced?: Date; // Contract end date
  aiAssistantEnabled?: boolean; // AI Assistant enabled state for this contact
}

// AI Assistant Bot Info - global settings to constrain bot behavior
export interface AIAssistantBotInfo {
  role: string; // Required: Bot's role/title (e.g., "Customer Service Representative", "Sales Assistant")
  workContent: string; // Required: Bot's work content/domain (e.g., "E-commerce customer support", "Product inquiries")
  additionalInfo?: string; // Optional: Additional constraints or information
}

export interface WAContact {
  id: string;
  name: string;
  displayName?: string;
  phone: string;
  formattedPhone?: string;
  server?: string;
  serverName?: string;
  profilePicThumb?: string;
  pushname?: string;
  shortName?: string;
  formattedName?: string;
  notifyName?: string;
  status?: string;
  verifiedLevel?: number;
  verifiedName?: string;
  labels?: string[];
  isMyContact?: boolean;
  isWaContact?: boolean;
  isMe?: boolean;
  isUser?: boolean;
  isGroup?: boolean;
  isBusiness?: boolean;
  isEnterprise?: boolean;
  isContactBlocked?: boolean;
  businessProfile?: string;
  lastSeen?: string;
  isManual?: boolean;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  pin?: boolean;
  spam?: boolean;
  online?: boolean;
  preview?:any;
  hasChat?:boolean;
  linkedId?: string; // Members of a group only: the other ID that WhatsApp itself links with this person
  duplicateIds?: string[]; // Store duplicate contact IDs (e.g., @lid numbers with same phone)
}

/** What WhatsApp knows about a group and the user in it. Missing: WhatsApp has not loaded it yet. */
export interface GroupInfo {
  id: string;
  /** The home of a community, which is not a chat. */
  isCommunity?: boolean;
  memberCount?: number;
  onlyAdminsSend?: boolean;
  isMember?: boolean;
  role?: 'owner' | 'admin' | 'member';
}
