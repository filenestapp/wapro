import { debugLogger } from '../../../utils/debug';
import { Singleton } from '../../../utils/Singleton';

/**
 * Dropdown positioning result
 */
export interface DropdownPosition {
  top: number;
  left: number;
  position: 'above' | 'below' | 'center';
}

/**
 * Button rectangle information
 */
export interface ButtonRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
  width: number;
  centerY: number;
}

/**
 * DropdownPositioner - Manages intelligent dropdown positioning algorithm
 *
 * Uses three-zone positioning system:
 * - Top 25%: Show dropdown below button
 * - Middle 50%: Show dropdown centered relative to button
 * - Bottom 25%: Show dropdown above button
 *
 * Includes boundary checking to prevent dropdown from going off-screen.
 */
export class DropdownPositioner extends Singleton<DropdownPositioner> {
  constructor() {
    super();
  }

  /**
   * Calculate optimal dropdown position based on button location and viewport
   *
   * @param button - The button element to position dropdown relative to
   * @param dropdownHeight - Height of the dropdown (measured after creation)
   * @param dropdownWidth - Width of the dropdown (optional, for horizontal adjustment)
   * @returns Position object with top, left coordinates and position type
   */
  calculatePosition(
    button: HTMLElement,
    dropdownHeight: number,
    _dropdownWidth?: number
  ): DropdownPosition {
    const buttonRect = this.getButtonRect(button);
    const viewport = this.getViewportInfo();

    debugLogger.log('[DropdownPositioner] Button position:', {
      top: buttonRect.top,
      bottom: buttonRect.bottom,
      centerY: buttonRect.centerY,
      viewportHeight: viewport.height
    });

    // Determine position zone
    const position = this.determinePositionZone(buttonRect.centerY, viewport.height);

    debugLogger.log('[DropdownPositioner] Position zone:', position, 'buttonCenterY:', buttonRect.centerY);

    // Calculate initial position
    let result = this.calculateInitialPosition(buttonRect, position, dropdownHeight);

    // Adjust for boundaries
    result = this.adjustForBoundaries(result, buttonRect, dropdownHeight, viewport);

    debugLogger.log('[DropdownPositioner] Final position:', {
      top: result.top,
      left: result.left,
      position: result.position
    });

    return result;
  }

  /**
   * Get button rectangle information
   */
  private getButtonRect(button: HTMLElement): ButtonRect {
    const rect = button.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      height: rect.height,
      width: rect.width,
      centerY: rect.top + rect.height / 2
    };
  }

  /**
   * Get viewport information
   */
  private getViewportInfo(): { height: number; width: number } {
    return {
      height: window.innerHeight,
      width: window.innerWidth
    };
  }

  /**
   * Determine which zone the button is in for positioning
   *
   * Three-zone system:
   * - Top 25% → position below
   * - Bottom 25% → position above
   * - Middle 50% → position center
   */
  private determinePositionZone(
    buttonCenterY: number,
    viewportHeight: number
  ): 'above' | 'below' | 'center' {
    const upperZone = viewportHeight * 0.25;
    const lowerZone = viewportHeight * 0.75;

    if (buttonCenterY < upperZone) {
      // Top 25% - show below
      return 'below';
    } else if (buttonCenterY > lowerZone) {
      // Bottom 25% - show above
      return 'above';
    } else {
      // Middle 50% - show centered
      return 'center';
    }
  }

  /**
   * Calculate initial dropdown position based on zone
   */
  private calculateInitialPosition(
    buttonRect: ButtonRect,
    position: 'above' | 'below' | 'center',
    _dropdownHeight: number
  ): DropdownPosition {
    // Horizontal position: always to the right of button (8px spacing)
    const left = buttonRect.right + 8;

    let top: number;

    if (position === 'below') {
      // Top zone - show below button
      top = buttonRect.bottom + 8;
      debugLogger.log('[DropdownPositioner] Initial: below button, top:', top);
    } else if (position === 'above') {
      // Bottom zone - show above button (will be adjusted for height)
      top = buttonRect.top;
      debugLogger.log('[DropdownPositioner] Initial: above button (before adjustment)');
    } else {
      // Middle zone - will center after measuring
      top = buttonRect.top;
      debugLogger.log('[DropdownPositioner] Initial: centered (before adjustment)');
    }

    return { top, left, position };
  }

  /**
   * Adjust position to prevent dropdown from going off-screen
   */
  private adjustForBoundaries(
    initial: DropdownPosition,
    buttonRect: ButtonRect,
    dropdownHeight: number,
    viewport: { height: number; width: number }
  ): DropdownPosition {
    let { top, left, position } = initial;
    const margin = 20; // Minimum margin from viewport edges

    // Vertical adjustment based on position zone
    if (position === 'below') {
      // Keep below button, check if would go off bottom
      if (top + dropdownHeight > viewport.height - margin) {
        // Would go off bottom, show above instead
        top = buttonRect.top - dropdownHeight - 8;
        position = 'above'; // Update position after adjustment
        debugLogger.log('[DropdownPositioner] Adjusted: below → above, new top:', top);
      }
    } else if (position === 'above') {
      // Show above button
      top = buttonRect.top - dropdownHeight - 8;
      debugLogger.log('[DropdownPositioner] Final top (above):', top);

      // Check if would go off top
      if (top < margin) {
        // Would go off top, show below instead
        top = buttonRect.bottom + 8;
        position = 'below'; // Update position after adjustment
        debugLogger.log('[DropdownPositioner] Adjusted: above → below, new top:', top);
      }
    } else {
      // Center the dropdown vertically relative to button
      top = buttonRect.top - (dropdownHeight - buttonRect.height) / 2;
      debugLogger.log('[DropdownPositioner] Centered, top:', top);

      // Check boundaries for centered position
      if (top < margin) {
        // Too close to top, adjust down
        top = margin;
        debugLogger.log('[DropdownPositioner] Centered → top margin, top:', top);
      } else if (top + dropdownHeight > viewport.height - margin) {
        // Too close to bottom, adjust up
        top = viewport.height - dropdownHeight - margin;
        debugLogger.log('[DropdownPositioner] Centered → bottom margin, top:', top);
      }
    }

    // Horizontal adjustment for right edge (deferred, needs actual dropdown width)
    // This is handled in the caller with setTimeout after dropdown is rendered

    return { top, left, position };
  }

  /**
   * Adjust horizontal position if dropdown would go off right edge
   *
   * This should be called after the dropdown is rendered and its actual width is known
   *
   * @param currentLeft - Current left position
   * @param dropdownWidth - Actual dropdown width
   * @param buttonRect - Button rectangle info
   * @param viewportWidth - Viewport width
   * @returns Adjusted left position
   */
  adjustHorizontalPosition(
    currentLeft: number,
    dropdownWidth: number,
    buttonRect: ButtonRect,
    viewportWidth: number
  ): number {
    const rightEdge = currentLeft + dropdownWidth;
    const margin = 20;

    if (rightEdge > viewportWidth - margin) {
      // Would go off right edge, show to the left of button instead
      const adjustedLeft = buttonRect.left - dropdownWidth - 8;
      debugLogger.log('[DropdownPositioner] Adjusted left position to avoid overflow:', adjustedLeft);
      return adjustedLeft;
    }

    return currentLeft;
  }
}
