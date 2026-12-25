import { TranslateService } from '../services/TranslateService';
import { debugLogger } from '../utils/debug';
import { contentI18n } from '../services/i18nService';
import { ensureWAProThemeInjected } from '../utils/style';
import { toast } from '../utils/toastUtils';
import { showLoadingOnButton, clearLoadingFromButton } from '../utils/buttonLoading';
import { failureText } from '../utils/failureText';

interface SmartReplyData {
    summarize: string;
    questions: string[];
    todos: Array<{
        date: string;
        content: string;
        done: boolean;
    }>;
    replies: Array<{
        type: string;
        en: string;
        nativeLanguage: string;
    }>;
}

export async function handleSmartReply(wpPlus: any, smartReplyBtn: HTMLElement, chatId: string): Promise<void> {
    debugLogger.log('Smart reply button clicked', chatId);
    // Ensure shared theme is present for consistent UI
    ensureWAProThemeInjected();
    
    // Set loading state: swap only icon to loading.svg with rotation
    showLoadingOnButton(smartReplyBtn);
    
    try {
        // Use TranslateService method with caching
        const translateService = TranslateService.getInstance();
        translateService.setWAPro(wpPlus);
        
        const response = await translateService.generateSmartReplies(
            chatId, 
            contentI18n.getCurrentLanguage(), 
            10
        );
        
        if (response.success && response.data.data) {
            showSmartRepliesPopup(response.data.data, wpPlus, chatId);
        } else if (response.error === 'No chat records available') {
            toast.error(contentI18n.t('smartReply.noRecords'));
        } else {
            toast.error(response.error ? failureText(response.error, key => contentI18n.t(key)) : contentI18n.t('smartReplyFailed'));
        }
        
    } catch (error) {
        debugLogger.error('Error in handleSmartReply:', error);
        toast.error(failureText(error, key => contentI18n.t(key)));
    } finally {
        // Restore button state (original icon and styles)
        clearLoadingFromButton(smartReplyBtn);
    }
}

// Loading helpers now imported from utils/buttonLoading

// Shows a text exactly as written.
const escapeHtml = (value: unknown): string =>
    String(value ?? '').replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

function showSmartRepliesPopup(data: SmartReplyData, wpPlus: any, chatId: string): void {
    const currentLang = contentI18n.getCurrentLanguage();
    const isEnglish = currentLang === 'en';
    
    // Inject enhanced styles for the Smart Reply popup
    if (!document.getElementById('smart-reply-popup-styles')) {
        const style = document.createElement('style');
        style.id = 'smart-reply-popup-styles';
        style.textContent = `
          /* Overlay and Container */
          .sr-overlay { 
            position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: 10000; 
            display: flex; align-items: center; justify-content: center; backdrop-filter: blur(3px);
            padding: 20px; box-sizing: border-box;
          }
          .sr-container { 
            width: 100%; max-width: 800px; max-height: 90vh; 
            background: white; border-radius: 16px; overflow: hidden;
            box-shadow: 0 24px 64px rgba(0,0,0,0.3);
            display: flex; flex-direction: column;
          }
          
          /* Header */
          .sr-header {
            padding: 20px 24px 16px; border-bottom: 1px solid #e5e7eb;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white; position: relative;
          }
          .sr-header h2 { margin: 0; font-size: 20px; font-weight: 600; }
          .sr-close-btn {
            position: absolute; top: 16px; right: 20px; 
            background: rgba(255,255,255,0.2); border: none; color: white;
            width: 32px; height: 32px; border-radius: 50%; cursor: pointer;
            display: flex; align-items: center; justify-content: center;
            font-size: 18px; font-weight: bold; transition: all 0.2s;
          }
          .sr-close-btn:hover { background: rgba(255,255,255,0.3); transform: scale(1.1); }
          
          /* Body */
          .sr-body { 
            padding: 0; max-height: calc(90vh - 80px); overflow-y: auto;
            scrollbar-width: thin; scrollbar-color: #cbd5e0 transparent;
          }
          .sr-body::-webkit-scrollbar { width: 6px; }
          .sr-body::-webkit-scrollbar-track { background: transparent; }
          .sr-body::-webkit-scrollbar-thumb { background: #cbd5e0; border-radius: 3px; }
          
          /* Sections */
          .sr-section { margin: 0; border-bottom: 1px solid #f3f4f6; }
          .sr-section:last-child { border-bottom: none; }
          .sr-section-header {
            padding: 16px 24px 12px; background: #fafbfc;
            border-bottom: 1px solid #e5e7eb;
          }
          .sr-section-title { 
            margin: 0; color: #374151; display: flex; align-items: center; gap: 8px; 
            font-size: 15px; font-weight: 600; text-transform: uppercase; 
            letter-spacing: 0.5px;
          }
          .sr-section-content { padding: 20px 24px; }
          
          /* Summary Card */
          .sr-summary-card { 
            background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%); 
            border: 1px solid #0ea5e9; border-radius: 12px; padding: 16px;
            font-size: 14px; line-height: 1.6; color: #0c4a6e;
            word-wrap: break-word; overflow-wrap: break-word;
          }
          
          /* Questions */
          .sr-questions-list { 
            margin: 0; padding: 0; list-style: none; space-y: 8px;
          }
          .sr-questions-list li {
            padding: 12px 16px; background: #fff7ed; border-left: 4px solid #f97316;
            border-radius: 8px; font-size: 14px; line-height: 1.5; color: #9a3412;
            margin-bottom: 8px; word-wrap: break-word; overflow-wrap: break-word;
          }
          .sr-questions-list li:before { content: "Q: "; font-weight: 600; color: #ea580c; }
          
          /* Todos */
          .sr-todos-container { display: flex; flex-direction: column; gap: 12px; }
          .sr-todo { 
            background: white; border: 1px solid #e5e7eb; border-radius: 12px; 
            padding: 16px; position: relative; overflow: hidden;
            box-shadow: 0 1px 3px rgba(0,0,0,0.1);
          }
          .sr-todo:before {
            content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px;
            background: var(--todo-color, #f97316);
          }
          .sr-todo.completed:before { --todo-color: #10b981; }
          .sr-todo.pending:before { --todo-color: #f59e0b; }
          .sr-todo-date { 
            font-size: 12px; font-weight: 600; color: #6b7280; 
            text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px;
          }
          .sr-todo-content { 
            font-size: 14px; line-height: 1.5; color: #374151; margin-bottom: 12px;
            word-wrap: break-word; overflow-wrap: break-word;
          }
          .sr-todo-badge { 
            display: inline-flex; align-items: center; gap: 6px; 
            padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 500;
          }
          .sr-todo-badge.completed { 
            background: rgba(16,185,129,0.1); color: #065f46; 
            border: 1px solid rgba(16,185,129,0.3);
          }
          .sr-todo-badge.pending { 
            background: rgba(245,158,11,0.1); color: #92400e; 
            border: 1px solid rgba(245,158,11,0.3);
          }
          
          /* Reply Tabs */
          .sr-reply-section { background: #f8fafc; }
          .sr-tabs { 
            display: flex; background: #e2e8f0; border-radius: 8px 8px 0 0; 
            margin: 0; padding: 4px;
          }
          .sr-tab-btn { 
            flex: 1; padding: 10px 16px; border: none; background: transparent; 
            color: #64748b; cursor: pointer; font-size: 14px; font-weight: 500;
            border-radius: 6px; transition: all 0.2s;
          }
          .sr-tab-btn.active { 
            background: white; color: #3730a3; box-shadow: 0 1px 3px rgba(0,0,0,0.1);
          }
          
          /* Reply Items */
          .sr-replies-container { 
            padding: 16px; max-height: 300px; overflow-y: auto;
            background: white; border-radius: 0 0 8px 8px;
          }
          .reply-item { 
            margin-bottom: 12px; padding: 16px; background: #f8fafc; 
            border: 1px solid #e2e8f0; border-radius: 12px; cursor: pointer; 
            transition: all 0.2s ease; position: relative; overflow: hidden;
          }
          .reply-item:hover { 
            transform: translateY(-2px); box-shadow: 0 8px 25px rgba(0,0,0,0.15); 
            background: white; border-color: #3b82f6;
          }
          .reply-item:last-child { margin-bottom: 0; }
          .reply-item .title { 
            font-weight: 600; color: #3730a3; font-size: 12px; 
            text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px;
          }
          .reply-item .content { 
            font-size: 14px; line-height: 1.5; color: #374151;
            word-wrap: break-word; overflow-wrap: break-word;
          }
          .reply-item:hover .content { color: #1f2937; }
          
          /* Responsive Design */
          @media (max-width: 640px) {
            .sr-overlay { padding: 16px; }
            .sr-container { max-width: 100%; }
            .sr-header, .sr-section-header, .sr-section-content { padding-left: 16px; padding-right: 16px; }
            .sr-close-btn { top: 12px; right: 16px; }
            .sr-section-title { font-size: 14px; }
            .sr-replies-container { max-height: 250px; }
          }
          
          /* Animation */
          .sr-container { animation: slideUp 0.3s ease-out; }
          @keyframes slideUp {
            from { opacity: 0; transform: translateY(30px) scale(0.95); }
            to { opacity: 1; transform: translateY(0) scale(1); }
          }
        `;
        document.head.appendChild(style);
    }
    
    const popupContent = `
        <div class="sr-container">
          <!-- Header -->
          <div class="sr-header">
            <h2>${contentI18n.t('smartReply.title') || 'Smart Reply'}</h2>
            <button class="sr-close-btn">&times;</button>
          </div>
          
          <!-- Body -->
          <div class="sr-body">
            <!-- Summary Section -->
            <div class="sr-section">
              <div class="sr-section-header">
                <h3 class="sr-section-title">📝 ${contentI18n.t('smartReply.summary') || 'Summary'}</h3>
              </div>
              <div class="sr-section-content">
                <div class="sr-summary-card">${escapeHtml(data.summarize)}</div>
              </div>
            </div>
            
            <!-- Questions Section -->
            ${data.questions.length > 0 ? `
            <div class="sr-section">
              <div class="sr-section-header">
                <h3 class="sr-section-title">❓ ${contentI18n.t('smartReply.questions') || 'Questions'}</h3>
              </div>
              <div class="sr-section-content">
                <ul class="sr-questions-list">
                  ${data.questions.map(q => `<li>${escapeHtml(q)}</li>`).join('')}
                </ul>
              </div>
            </div>
            ` : ''}
            
            <!-- Todos Section -->
            ${data.todos.length > 0 ? `
            <div class="sr-section">
              <div class="sr-section-header">
                <h3 class="sr-section-title">✅ ${contentI18n.t('smartReply.todos') || 'Todos'}</h3>
              </div>
              <div class="sr-section-content">
                <div class="sr-todos-container">
                  ${data.todos.map(todo => `
                    <div class="sr-todo ${todo.done ? 'completed' : 'pending'}">
                      <div class="sr-todo-date">${escapeHtml(todo.date)}</div>
                      <div class="sr-todo-content">${escapeHtml(todo.content)}</div>
                      <div class="sr-todo-badge ${todo.done ? 'completed' : 'pending'}">
                        ${todo.done ? '✓ ' + (contentI18n.t('smartReply.completed') || 'Completed') : '⏳ ' + (contentI18n.t('smartReply.pending') || 'Pending')}
                      </div>
                    </div>
                  `).join('')}
                </div>
              </div>
            </div>
            ` : ''}
            
            <!-- Smart Replies Section -->
            <div class="sr-section sr-reply-section">
              <div class="sr-section-header">
                <h3 class="sr-section-title">💬 ${contentI18n.t('smartReply.replies') || 'Smart Replies'}</h3>
              </div>
              <div class="sr-section-content" style="padding: 0;">
                <div class="sr-tabs">
                  <button class="sr-tab-btn ${isEnglish ? 'active' : ''}" data-tab="en">${contentI18n.t('smartReply.english') || 'English'}</button>
                  <button class="sr-tab-btn ${!isEnglish ? 'active' : ''}" data-tab="native">${contentI18n.t('smartReply.native') || '中文'}</button>
                </div>
                <div class="sr-replies-container">
                  <div id="sr-replies-en" class="reply-content" style="display: ${isEnglish ? 'block' : 'none'};">
                    ${data.replies.map((reply, index) => `
                      <div class="reply-item" data-text="${escapeHtml(reply.en)}" data-index="${index}">
                        <div class="title">${escapeHtml(contentI18n.t('smartReply.replyType.' + reply.type))}</div>
                        <div class="content">${escapeHtml(reply.en)}</div>
                      </div>
                    `).join('')}
                  </div>
                  <div id="sr-replies-native" class="reply-content" style="display: ${!isEnglish ? 'block' : 'none'};">
                    ${data.replies.map((reply, index) => `
                      <div class="reply-item" data-text="${escapeHtml(reply.nativeLanguage)}" data-index="${index}">
                        <div class="title">${escapeHtml(contentI18n.t('smartReply.replyType.' + reply.type))}</div>
                        <div class="content">${escapeHtml(reply.nativeLanguage)}</div>
                      </div>
                    `).join('')}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
    `;
    
    // Create overlay and popup
    const overlay = document.createElement('div');
    overlay.className = 'sr-overlay';
    overlay.innerHTML = popupContent;
    document.body.appendChild(overlay);
    
    // Close handlers
    const closePopup = () => {
        overlay.remove();
        window.removeEventListener('keydown', escHandler);
    };
    
    // Close on overlay click or ESC
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closePopup(); });
    const escHandler = (e: KeyboardEvent) => { 
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closePopup();
      }
    };
    window.addEventListener('keydown', escHandler);
    
    // Close button handler
    const closeBtn = overlay.querySelector('.sr-close-btn');
    if (closeBtn) {
        closeBtn.addEventListener('click', closePopup);
    }
    
    // Add event listeners for tab switching
    const tabBtns = overlay.querySelectorAll('.sr-tab-btn');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            const target = e.target as HTMLElement;
            const tabType = target.getAttribute('data-tab') as 'en' | 'native';
            switchReplyTab(tabType, overlay);
        });
    });
    
    // Add event listeners for reply items
    const replyItems = overlay.querySelectorAll('.reply-item');
    replyItems.forEach(item => {
        item.addEventListener('click', (e) => {
            const target = e.currentTarget as HTMLElement;
            const text = target.getAttribute('data-text') || '';
            insertReplyText(text, wpPlus, chatId);
            closePopup(); // Close popup after selecting reply
        });
    });
}

function switchReplyTab(tabType: 'en' | 'native', container: HTMLElement): void {
    // Update tab buttons within the container
    const tabBtns = container.querySelectorAll('.sr-tab-btn');
    tabBtns.forEach(btn => {
        btn.classList.remove('active');
    });
    
    const activeBtn = tabType === 'en' ? tabBtns[0] : tabBtns[1];
    if (activeBtn) {
        activeBtn.classList.add('active');
    }
    
    // Update content visibility within the container
    const enContent = container.querySelector('#sr-replies-en') as HTMLElement;
    const nativeContent = container.querySelector('#sr-replies-native') as HTMLElement;
    
    if (tabType === 'en') {
        if (enContent) enContent.style.display = 'block';
        if (nativeContent) nativeContent.style.display = 'none';
    } else {
        if (enContent) enContent.style.display = 'none';
        if (nativeContent) nativeContent.style.display = 'block';
    }
}

function insertReplyText(text: string, wpPlus: any, chatId: string): void {
    try {
        // Use wpPlus.setInputText method
        if (wpPlus && wpPlus.setInputText) {
            wpPlus.setInputText(text, chatId);
            debugLogger.log('Smart Reply: Text inserted successfully');
        } else {
            debugLogger.error('wpPlus.setInputText method not available');
            return;
        }
        
    } catch (error) {
        debugLogger.error('Error inserting reply text:', error);
    }
}

