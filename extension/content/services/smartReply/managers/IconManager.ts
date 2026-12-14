import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';

/**
 * IconManager - Manages SVG icon loading, caching, and styling

Handles:
- SVG icon loading with caching
- Icon mask and color application
- SVG dimension management
- Fallback icon handling
*/
export class IconManager extends Singleton<IconManager> {
  private svgCache: Map<string, string> = new Map();

  constructor() {
    super();
  }

  /**
   * Load SVG icon with caching support
   *
   * @param iconName - Name of the icon file (without .svg extension)
   * @returns Promise resolving to SVG content string
   */
  async loadSVGIcon(iconName: string): Promise<string> {
    // Check cache first
    if (this.svgCache.has(iconName)) {
      return this.svgCache.get(iconName)!;
    }

    try {
      const iconPath = chrome.runtime.getURL(`assets/functions/${iconName}.svg`);
      const response = await fetch(iconPath);
      if (response.ok) {
        const svgContent = await response.text();
        // Cache the SVG content
        this.svgCache.set(iconName, svgContent);
        return svgContent;
      }
    } catch (error) {
      debugLogger.warn(`Failed to load SVG icon: ${iconName}`, error);
    }

    // Fallback to puzzle icon
    const fallbackName = 'puzzle';
    if (this.svgCache.has(fallbackName)) {
      return this.svgCache.get(fallbackName)!;
    }

    try {
      const fallbackPath = chrome.runtime.getURL('assets/functions/puzzle.svg');
      const response = await fetch(fallbackPath);
      if (response.ok) {
        const svgContent = await response.text();
        // Cache the fallback SVG content
        this.svgCache.set(fallbackName, svgContent);
        return svgContent;
      }
    } catch (fallbackError) {
      debugLogger.warn('Failed to load fallback puzzle icon', fallbackError);
    }

    // Ultimate fallback - hardcoded SVG
    const hardcodedSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 5v18c0 .8-.7 1.5-1.5 1.5H1c-.8 0-1.5-.7-1.5-1.5V10c0-.8.7-1.5 1.5-1.5h9c.8 0 1.5-.7 1.5-1.5V5c0-.8.7-1.5 1.5-1.5h1c.8 0 1.5.7 1.5 1.5z"/></svg>';
    this.svgCache.set(iconName, hardcodedSvg);
    return hardcodedSvg;
  }

  /**
   * Apply mask image and color to button icon
   *
   * @param button - Button element containing the icon
   */
  applyIconMaskAndColor(button: HTMLElement): void {
    const icon = button.querySelector('.wa-plus-icon') as HTMLElement | null;
    if (!icon) return;

    const iconUrl = icon.getAttribute('data-icon-url') || '';
    this.applyMaskImage(icon, iconUrl);

    // Use button text color so icon matches the visual design
    const styles = getComputedStyle(button);
    const color = styles.color || '#fff';
    icon.style.backgroundColor = color;
  }

  /**
   * Apply mask image to icon element
   *
   * @param icon - Icon element
   * @param url - URL of the mask image
   */
  applyMaskImage(icon: HTMLElement, url: string): void {
    icon.style.maskImage = `url(${url})`;
  }

  /**
   * Set consistent SVG dimensions for icons
   *
   * @param element - Element containing the SVG
   * @param width - Width dimension (default: '12')
   * @param height - Height dimension (default: '12')
   */
  setSVGDimensions(element: HTMLElement, width: string = '12', height: string = '12'): void {
    const svg = element.querySelector('svg');
    if (svg) {
      svg.setAttribute('width', width);
      svg.setAttribute('height', height);
    }
  }

  /**
   * Clear the SVG icon cache
   */
  clearCache(): void {
    this.svgCache.clear();
  }

  /**
   * Get cache size for debugging purposes
   *
   * @returns Number of cached SVG icons
   */
  getCacheSize(): number {
    return this.svgCache.size;
  }
}
