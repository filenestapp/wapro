import { SmartReplyButtonsUI } from "./ui/SmartReplyButtonsUI";
import { ChatStripUI } from "./ui/ChatStripUI";
import { SlashReplyUI } from "./ui/SlashReplyUI";
import { PluginManager } from "./smartReply/managers/PluginManager";
import { debugLogger } from '../utils/debug';
import { ChatMessageObserverUI } from "./chatMessage/ChatMessageObserverUI";
import { Singleton } from "../utils/Singleton";
import { CustomData, WAContact } from "../../src/types/whatsapp";

export class ActiveChatService extends Singleton<ActiveChatService> {
  private currentActiveChatId: any = null;
  private smartReplyButtonsUI: SmartReplyButtonsUI;
  private ChatMessageObserverUI: ChatMessageObserverUI | null = null;
  private WAPro: any;
  private activationTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super();
    this.smartReplyButtonsUI = SmartReplyButtonsUI.getInstance();
    this.ChatMessageObserverUI = ChatMessageObserverUI.getInstance();
  }

  public setWAPro(waPro: any, _currentUser: any): void {
    this.WAPro = waPro;
  }

  public handleActiveChatChange(chatId : string, customData: CustomData, contactInfo: WAContact): void {
    debugLogger.log('Active chat changed:', chatId);
    if (!chatId) {
      this.handleChatDeactivation();
      return;
    }

    if (chatId === this.currentActiveChatId) {
      // A same-chat refresh can follow a replacement of the conversation pane.
      if (!this.activationTimer) {
        ChatStripUI.getInstance().mount(chatId, customData);
        PluginManager.getInstance().restorePlugins(chatId);
        if (!this.ChatMessageObserverUI?.isObserving()) {
          this.ChatMessageObserverUI?.initializeChatMessageObserver();
        }
      }
      return;
    }

    this.ChatMessageObserverUI?.disconnect();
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
      // The strip goes in first: plugin badges are placed inside it.
      ChatStripUI.getInstance().mount(_chatId, customData);
      SlashReplyUI.getInstance().start();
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
    ChatStripUI.getInstance().unmount();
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
