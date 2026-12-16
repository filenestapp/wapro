// Shared theme and UI style injection for WA Pro content UIs

let themeInjected = false;

export function ensureWAProThemeInjected(): void {
  if (themeInjected) return;
  const id = 'wa-plus-theme-styles';
  if (document.getElementById(id)) {
    themeInjected = true;
    return;
  }
  const style = document.createElement('style');
  style.id = id;
  style.textContent = `
    :root {
      --wa-bg: #ffffff;
      --wa-bg-muted: #f8f9fa;
      --wa-surface: #ffffff;
      --wa-border: #e9ecef;
      --wa-text: #1f2937; /* gray-800 */
      --wa-text-muted: #6b7280; /* gray-500 */
      --wa-primary: #5B3BEA;
      --wa-primary-hover: #4A2BC9;
      --wa-secondary: #1877F2;
      --wa-secondary-hover: #166FE5;
      --wa-accent: #8E44AD;
      --wa-accent-hover: #7D3C98;
      --wa-warning: #FF6B35;
      --wa-warning-hover: #E55A2B;
      --wa-danger: #dc3545;
      --wa-success: #22c55e;
      --wa-shadow: 0 8px 24px rgba(0,0,0,0.12);
      --wa-radius: 12px;
      --wa-radius-sm: 8px;
      --wa-radius-pill: 999px;
      --wa-blur: saturate(180%) blur(10px);
    }

    /* Generic button */
    .wa-plus-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      border-radius: var(--wa-radius-pill);
      font-size: 12px;
      font-weight: 500;
      color: #fff;
      border: none;
      cursor: pointer;
      transition: all .2s ease;
      box-shadow: 0 4px 12px rgba(0,0,0,0.08);
    }
    .wa-plus-btn:hover { transform: translateY(-1px); filter: brightness(1.03); }
    .wa-plus-btn:disabled { opacity: .7; cursor: not-allowed; transform: none; }

    .wa-btn-primary { background: var(--wa-primary); }
    .wa-btn-primary:hover { background: var(--wa-primary-hover); }
    .wa-btn-secondary { background: var(--wa-secondary); }
    .wa-btn-secondary:hover { background: var(--wa-secondary-hover); }
    .wa-btn-accent { background: var(--wa-accent); }
    .wa-btn-accent:hover { background: var(--wa-accent-hover); }
    .wa-btn-warning { background: var(--wa-warning); }
    .wa-btn-warning:hover { background: var(--wa-warning-hover); }
    .wa-btn-info { background: #0ea5e9; }
    .wa-btn-info:hover { background: #0284c7; }
    .wa-btn-success { background: var(--wa-success); }
    .wa-btn-success:hover { background: #16a34a; }

    /* Container chips */
    .wa-chip {
      background: var(--wa-bg-muted);
      border: 1px solid var(--wa-border);
      border-radius: var(--wa-radius-pill);
      padding: 4px 10px;
      color: var(--wa-text-muted);
    }

    /* Card */
    .wa-card {
      background: var(--wa-surface);
      border: 1px solid var(--wa-border);
      border-radius: var(--wa-radius);
      box-shadow: var(--wa-shadow);
    }

    /* Toolbar container */
    .wa-toolbar {
      display: flex;
      gap: 8px;
      padding: 12px;
      background: transparent;
      flex-wrap: wrap;
    }

    /* Close button */
    .wa-close-btn {
      background: none;
      border: none;
      color: var(--wa-text-muted);
      cursor: pointer;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      transition: background .2s ease, transform .2s ease;
    }
    .wa-close-btn:hover { background: rgba(0,0,0,0.06); transform: rotate(90deg); }

    /* Typography helpers */
    .wa-title { color: var(--wa-text); font-weight: 600; }
    .wa-subtle { color: var(--wa-text-muted); }

  `;
  document.head.appendChild(style);
  themeInjected = true;
}
