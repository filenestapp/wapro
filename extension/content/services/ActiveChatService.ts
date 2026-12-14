import { SmartReplyButtonsUI } from "./ui/SmartReplyButtonsUI";
import { debugLogger } from '../utils/debug';
import { ChatMessageObserverUI } from "./chatMessage/ChatMessageObserverUI";
import { Singleton } from "../utils/Singleton";
import { CustomData, WAContact } from "../../src/types/whatsapp";

export class ActiveChatService extends Singleton<ActiveChatService> {
  private currentActiveChatId: any = null;
  private smartReplyButtonsUI: SmartReplyButtonsUI;
  private ChatMessageObserverUI: ChatMessageObserverUI | null = null;
  private WAPro: any;
  private currentUser: any;
  private activationTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super();
    this.smartReplyButtonsUI = SmartReplyButtonsUI.getInstance();
    this.ChatMessageObserverUI = ChatMessageObserverUI.getInstance();
  }

  public setWAPro(waPro: any, currentUser: any): void {
    this.WAPro = waPro;
    this.currentUser = currentUser;
  }

  public handleActiveChatChange(chatId : string, customData: CustomData, contactInfo: WAContact): void {
    debugLogger.log('Active chat changed:', chatId);
    if (!chatId) {
      this.handleChatDeactivation();
      return;
    }

    if (chatId === this.currentActiveChatId) {
      return;
    }

    this.currentActiveChatId = chatId;
    this.handleChatActivation(chatId, customData, contactInfo);
  };

  private handleChatActivation(_chatId: string, customData: CustomData, contactInfo: WAContact): void {
    this.clearActivationTimer();

    this.activationTimer = setTimeout(() => {
      if (_chatId !== this.currentActiveChatId) {
        return;
      }
      debugLogger.log('Inserting smart reply buttons...');
      // Start observing chat messages
      this.smartReplyButtonsUI.setChatId(this.WAPro, _chatId, customData, contactInfo);
      this.smartReplyButtonsUI.insertSmartReplyButtons();
      this.ChatMessageObserverUI?.init();
      this.ChatMessageObserverUI?.setCustomData(customData);
      this.ChatMessageObserverUI?.setCurrentChatId(_chatId, this.WAPro);
      this.ChatMessageObserverUI?.initializeChatMessageObserver();
      this.activationTimer = null;
    }, 1000); // Delay to ensure chat UI is loaded
  }

  public updateChatButtonsConfig(config: any): void {
    this.smartReplyButtonsUI.updateButtons(config);
  }

  private handleChatDeactivation(): void {
    this.clearActivationTimer();
    // Clear chat data when no chat is active
    this.currentActiveChatId = null;
    // Stop observing
    this.ChatMessageObserverUI?.init();
  }

  private clearActivationTimer(): void {
    if (!this.activationTimer) {
      return;
    }
    clearTimeout(this.activationTimer);
    this.activationTimer = null;
  }

  // Getter methods
  public getCurrentActiveChatId(): any {
    return this.currentActiveChatId;
  }
}
