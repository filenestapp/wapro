import { COMPANION_WIDTH } from './companionLayout';

export const COMPANION_CSS = `
:root { --wapro-note: #FFF4D6; --wapro-note-text: #4B4022; --wapro-note-mute: #6E5F33; }
html[data-wa-pro-theme="dark"] { --wapro-note: #3A3118; --wapro-note-text: #F3E3B4; --wapro-note-mute: #CDBD8C; }

/* The whole WhatsApp page gets narrower, and its chat list with it. Its own structure stays as it is. */
html[data-wa-pro-companion="beside"] #app {
  width: calc(100% - var(--wapro-companion-width)) !important;
  margin-right: var(--wapro-companion-width) !important;
}
html[data-wa-pro-companion="beside"] [data-wa-pro-column="list"] {
  box-sizing: border-box !important;
  flex: 0 0 var(--wapro-list-width) !important;
  width: var(--wapro-list-width) !important;
  min-width: 0 !important;
  max-width: none !important;
}
html[data-wa-pro-companion="beside"] [data-wa-pro-column="chat"] {
  flex: 1 1 0 !important;
  width: auto !important;
  min-width: 0 !important;
  max-width: none !important;
}
.wa-pro-companion {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 9000;
  width: var(--wapro-companion-width, ${COMPANION_WIDTH}px);
  max-width: calc(100vw - 48px);
  box-sizing: border-box;
  display: none;
  flex-direction: column;
  background: var(--wapro-strip);
  border-left: 1px solid var(--wapro-border);
  color: var(--wapro-text);
  font: 400 14px/1.5 var(--wapro-font);
  text-align: left;
}
html[data-wa-pro-companion="beside"] .wa-pro-companion,
html[data-wa-pro-companion="over"] .wa-pro-companion { display: flex; }
html[data-wa-pro-companion="over"] .wa-pro-companion { box-shadow: var(--wapro-shadow); }
.wa-pro-companion * { box-sizing: border-box; }
.wa-pro-companion :focus-visible { outline: 2px solid var(--wapro-grape-text); outline-offset: 2px; }
.wa-pro-companion button { font-family: inherit; cursor: pointer; }
.wa-pro-companion [hidden] { display: none !important; }

/* In the strip: long tags get shorter before the button that opens the companion is cut off. */
.wa-pro-strip-left > .wa-pro-chip {
  display: inline-block;
  flex: 0 1 auto;
  min-width: 36px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.wa-pro-strip-customer { color: var(--wapro-grape-text); }

.wa-pro-companion-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 56px;
  padding: 0 10px 0 16px;
  border-bottom: 1px solid var(--wapro-border);
  font-size: 16px;
  font-weight: 600;
}
.wa-pro-companion-collapse {
  margin-left: auto;
  width: 36px;
  height: 36px;
  padding: 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--wapro-mute);
}
.wa-pro-companion-collapse:hover { background: var(--wapro-hover); color: var(--wapro-text); }
.wa-pro-companion-collapse svg { display: block; width: 20px; height: 20px; }
.wa-pro-companion-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
}
.wa-pro-companion-name { margin: 0; font-size: 15px; font-weight: 600; overflow-wrap: anywhere; user-select: text; }
.wa-pro-companion-mute { margin: 2px 0 0; color: var(--wapro-mute); font-size: 13px; overflow-wrap: anywhere; user-select: text; }

.wa-pro-companion-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.wa-pro-companion-tag, .wa-pro-companion-add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  min-height: 28px;
  padding: 3px 11px;
  border: 1px solid var(--wapro-border);
  border-radius: 14px;
  background: var(--wapro-surface);
  color: var(--wapro-text);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
}
.wa-pro-companion-tag > span:not(.wa-pro-companion-dot) { min-width: 0; overflow-wrap: anywhere; }
.wa-pro-companion-tag.is-editable { padding-right: 3px; }
.wa-pro-companion-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; }
.wa-pro-companion-untag {
  flex: none;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--wapro-mute);
  font-size: 16px;
  line-height: 20px;
}
.wa-pro-companion-untag:hover { background: var(--wapro-hover); color: var(--wapro-text); }
.wa-pro-companion-add { border-style: dashed; border-color: var(--wapro-line); color: var(--wapro-grape-text); }
.wa-pro-companion-add:hover { background: var(--wapro-tint); }

.wa-pro-companion-picker {
  margin-top: 8px;
  border: 1px solid var(--wapro-line);
  border-radius: 12px;
  background: var(--wapro-surface);
  overflow: hidden;
}
.wa-pro-companion-picker input {
  display: block;
  width: 100%;
  height: 38px;
  padding: 0 12px;
  border: none;
  background: transparent;
  color: var(--wapro-text);
  font: 400 14px/1.4 var(--wapro-font);
}
.wa-pro-companion-picker input:focus-visible { outline-offset: -2px; border-radius: 12px; }
.wa-pro-companion-picker input::placeholder { color: var(--wapro-mute); opacity: 1; }
.wa-pro-companion-options { max-height: 208px; overflow-y: auto; padding: 0 6px 6px; }
.wa-pro-companion-options:empty { display: none; }
.wa-pro-companion-option {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.wa-pro-companion-option[aria-selected="true"], .wa-pro-companion-option:hover { background: var(--wapro-tint); }

.wa-pro-companion-note {
  margin-top: 12px;
  padding: 12px 14px 8px;
  border-radius: 12px;
  background: var(--wapro-note);
  color: var(--wapro-note-text);
}
.wa-pro-companion-note:focus-within { outline: 2px solid var(--wapro-grape-text); outline-offset: 2px; }
.wa-pro-companion-note textarea {
  display: block;
  width: 100%;
  min-height: 68px;
  max-height: 45vh;
  padding: 0;
  border: none;
  outline: none !important;
  resize: none;
  background: transparent;
  color: inherit;
  font: 400 14px/1.6 var(--wapro-font);
}
.wa-pro-companion-note textarea::placeholder { color: var(--wapro-note-mute); opacity: 1; }
.wa-pro-companion-note p { margin: 0 0 4px; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.wa-pro-companion-left { margin-bottom: 12px; color: var(--wapro-text); }
.wa-pro-companion-note .wa-pro-companion-left-text { max-height: 120px; margin: 0; overflow-y: auto; }
.wa-pro-companion-left .wa-pro-companion-link { margin: 12px 0 0 14px; }
.wa-pro-companion-status { min-height: 18px; color: var(--wapro-note-mute); font-size: 12px; line-height: 18px; }
.wa-pro-companion-status button {
  margin-left: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: 600 12px/18px var(--wapro-font);
  text-decoration: underline;
}
.wa-pro-companion-status.is-failed { color: var(--wapro-danger); }

.wa-pro-companion-link {
  margin-top: 14px;
  padding: 4px 0;
  border: none;
  background: transparent;
  color: var(--wapro-grape-text);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
}
.wa-pro-companion-link:hover { text-decoration: underline; }
.wa-pro-companion-card {
  padding: 14px;
  border: 1px solid var(--wapro-border);
  border-radius: 14px;
  background: var(--wapro-surface);
}
.wa-pro-companion-card p { margin: 0; }
.wa-pro-companion-card strong { display: block; margin-bottom: 6px; font-weight: 600; }
.wa-pro-companion-primary {
  min-height: 36px;
  margin-top: 12px;
  padding: 6px 14px;
  border: none;
  border-radius: 8px;
  background: var(--wapro-grape);
  color: #fff;
  font-size: 14px;
  font-weight: 600;
}
.wa-pro-companion-primary:hover { background: var(--wapro-grape-hover); }
.wa-pro-companion-secondary {
  min-height: 36px;
  margin-top: 12px;
  padding: 6px 14px;
  border: 1px solid var(--wapro-line);
  border-radius: 8px;
  background: transparent;
  color: var(--wapro-grape-text);
  font-size: 14px;
  font-weight: 600;
}
.wa-pro-companion-secondary:hover { background: var(--wapro-tint); }

.wa-pro-companion-reply {
  margin-bottom: 20px;
  padding: 14px;
  border: 1px solid var(--wapro-line);
  border-radius: 14px;
  background: var(--wapro-surface);
}
.wa-pro-companion-reply:focus { outline: none; }
.wa-pro-companion-reply h3 { margin: 0 0 6px; color: var(--wapro-grape-text); font-size: 14px; font-weight: 600; line-height: 20px; }
.wa-pro-companion-reply .wa-pro-companion-mute { margin: 0; }
.wa-pro-companion-reply textarea {
  display: block;
  width: 100%;
  min-height: 72px;
  max-height: 40vh;
  padding: 8px 10px;
  border: 1px solid var(--wapro-border);
  border-radius: 8px;
  resize: none;
  background: transparent;
  color: var(--wapro-text);
  font: 400 14px/1.6 var(--wapro-font);
}
.wa-pro-companion-reply-text { margin: 0; max-height: 40vh; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.wa-pro-companion-reply-notice { margin: 8px 0 0; white-space: pre-line; color: var(--wapro-mute); font-size: 13px; }
.wa-pro-companion-reply-notice:empty { display: none; }
.wa-pro-companion-reply-notice.is-warning { color: var(--wapro-danger); }
.wa-pro-companion-reply .wa-pro-companion-actions { flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.wa-pro-companion-reply .wa-pro-companion-actions:empty { display: none; }
.wa-pro-companion-reply .wa-pro-companion-actions > * { margin: 0; }
.wa-pro-companion-reply-write { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.wa-pro-companion-secondary:disabled { opacity: .6; cursor: default; }
.wa-pro-companion-section { margin-top: 22px; }
.wa-pro-companion-section h3 { margin: 0 0 8px; font-size: 14px; font-weight: 600; line-height: 24px; }
.wa-pro-companion-section-head { display: flex; justify-content: space-between; gap: 8px; }
.wa-pro-companion-section .wa-pro-companion-link { margin: 0 0 8px; padding: 0; line-height: 24px; }
.wa-pro-companion-follow-up {
  display: flex;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--wapro-border);
  background: var(--wapro-surface);
}
.wa-pro-companion-follow-up + .wa-pro-companion-follow-up { border-top: none; }
.wa-pro-companion-follow-up:first-child { border-radius: 14px 14px 0 0; }
.wa-pro-companion-follow-up:last-child { border-radius: 0 0 14px 14px; }
.wa-pro-companion-follow-up:only-child { border-radius: 14px; }
.wa-pro-companion-follow-up input { flex: none; width: 18px; height: 18px; margin: 2px 0 0; accent-color: var(--wapro-grape); cursor: pointer; }
.wa-pro-companion-follow-up-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; }
.wa-pro-companion-follow-up-text > span:first-child { font-weight: 500; overflow-wrap: anywhere; white-space: pre-line; }
.wa-pro-companion-time {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--wapro-mute);
  font-size: 13px;
  line-height: 20px;
  text-align: left;
}
button.wa-pro-companion-time:hover { color: var(--wapro-grape-text); text-decoration: underline; }
.wa-pro-companion-time.is-late { color: var(--wapro-danger); font-weight: 600; }
.wa-pro-companion-undo { color: var(--wapro-mute); font-size: 13px; overflow-wrap: anywhere; }
.wa-pro-companion-undo:not(:empty) { margin-top: 8px; }
.wa-pro-companion-undo button {
  margin-left: 8px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--wapro-grape-text);
  font-size: 13px;
  font-weight: 600;
}
.wa-pro-companion-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0 0 10px;
  padding: 14px;
  border: 1px solid var(--wapro-line);
  border-radius: 14px;
  background: var(--wapro-surface);
}
.wa-pro-companion-form :is(input, textarea) {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--wapro-border);
  border-radius: 8px;
  background: transparent;
  color: var(--wapro-text);
  color-scheme: light;
  font: 400 14px/1.4 var(--wapro-font);
}
.wa-pro-companion-form textarea { min-height: 38px; max-height: 120px; padding: 8px 10px; resize: none; }
html[data-wa-pro-theme="dark"] :is(.wa-pro-companion-form, .wa-pro-companion-follow-up) input { color-scheme: dark; }
.wa-pro-companion-form input[aria-invalid="true"] { border-color: var(--wapro-danger); }
.wa-pro-companion-form textarea::placeholder { color: var(--wapro-mute); opacity: 1; }
.wa-pro-companion-choices { display: flex; flex-wrap: wrap; gap: 6px; }
.wa-pro-companion-choice {
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid var(--wapro-border);
  border-radius: 14px;
  background: transparent;
  color: var(--wapro-text);
  font-size: 13px;
}
.wa-pro-companion-choice:hover { background: var(--wapro-hover); }
.wa-pro-companion-choice[aria-pressed="true"] { border-color: var(--wapro-line); background: var(--wapro-tint-strong); color: var(--wapro-grape-text); font-weight: 600; }
.wa-pro-companion-error { margin: 0; color: var(--wapro-danger); font-size: 13px; }
.wa-pro-companion-error:empty { display: none; }
.wa-pro-companion-actions { display: flex; align-items: center; gap: 14px; }
.wa-pro-companion-actions .wa-pro-companion-primary, .wa-pro-companion-actions .wa-pro-companion-link { margin: 0; }
.wa-pro-companion-primary:disabled { opacity: .6; cursor: default; }
.wa-pro-companion-more summary { display: flex; flex-wrap: wrap; gap: 0 8px; font-size: 14px; font-weight: 600; line-height: 24px; cursor: pointer; }
.wa-pro-companion-more summary::before { content: '›'; width: 10px; color: var(--wapro-mute); text-align: center; }
.wa-pro-companion-more[open] summary::before { transform: rotate(90deg); }
.wa-pro-companion-more-contract { color: var(--wapro-mute); font-size: 13px; font-weight: 400; }
.wa-pro-companion-more-contract.is-urgent { color: var(--wapro-danger); font-weight: 500; }
.wa-pro-companion-more .wa-pro-companion-rows { margin-top: 8px; }
.wa-pro-companion-rows { display: grid; grid-template-columns: fit-content(45%) minmax(0, 1fr); gap: 6px 14px; margin: 0; font-size: 13px; }
.wa-pro-companion-rows dt { color: var(--wapro-mute); overflow-wrap: anywhere; }
.wa-pro-companion-rows dd { margin: 0; overflow-wrap: anywhere; user-select: text; }
.wa-pro-companion-rows button { max-width: 100%; padding: 0; border: none; background: transparent; color: inherit; font-size: inherit; line-height: inherit; text-align: start; overflow-wrap: anywhere; white-space: pre-wrap; }
.wa-pro-companion-rows button:hover { color: var(--wapro-grape-text); text-decoration: underline; }
.wa-pro-companion-plugin .wa-pro-companion-card { max-height: 360px; overflow-y: auto; }
.wa-pro-companion-plugin h3 { overflow-wrap: anywhere; }
.wa-pro-companion-plugin strong { overflow-wrap: anywhere; }
.wa-pro-companion-plugin-text { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.wa-pro-companion-plugin .wa-pro-companion-actions { flex-wrap: wrap; gap: 4px 16px; margin-top: 10px; }
.wa-pro-companion-plugin a.wa-pro-companion-link { text-decoration: none; }
.wa-pro-companion-link[aria-disabled="true"] { opacity: .6; cursor: default; text-decoration: none; }
.wa-pro-companion-plugin .wa-pro-companion-error { margin-top: 8px; white-space: pre-line; }
.wa-pro-companion-skeleton { height: 12px; margin-top: 12px; border-radius: 6px; background: var(--wapro-tint-strong); }
`;
