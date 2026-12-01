export const TOOLTIP_GAP = 6
export const VIEWPORT_MARGIN = 8

export interface TooltipTriggerRect {
  top: number
  bottom: number
  right: number
}

export interface TooltipSize {
  width: number
  height: number
}

export interface ViewportSize {
  width: number
  height: number
}

export interface QuotaTooltipPosition {
  top: number
  left: number
  placement: 'bottom' | 'top'
}

/**
 * Position the quota tooltip below the trigger by default so top table rows are
 * never clipped by table headers; flip upward only when near the bottom viewport edge.
 */
export function computeQuotaTooltipPosition(
  trigger: TooltipTriggerRect,
  tooltip: TooltipSize,
  viewport: ViewportSize
): QuotaTooltipPosition {
  const spaceBelow = viewport.height - trigger.bottom - VIEWPORT_MARGIN
  const spaceAbove = trigger.top - VIEWPORT_MARGIN
  const placeAbove = spaceBelow < tooltip.height + TOOLTIP_GAP && spaceAbove > spaceBelow

  const rawTop = placeAbove
    ? Math.max(VIEWPORT_MARGIN, trigger.top - tooltip.height - TOOLTIP_GAP)
    : Math.max(
        VIEWPORT_MARGIN,
        Math.min(viewport.height - tooltip.height - VIEWPORT_MARGIN, trigger.bottom + TOOLTIP_GAP)
      )

  const rawLeft = trigger.right - tooltip.width
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - tooltip.width - VIEWPORT_MARGIN)
  const left = Math.min(Math.max(VIEWPORT_MARGIN, rawLeft), maxLeft)

  return {
    top: Math.round(rawTop),
    left: Math.round(left),
    placement: placeAbove ? 'top' : 'bottom'
  }
}
