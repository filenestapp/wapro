export const getDesignerGridClassName = (paletteCollapsed) => (
  paletteCollapsed
    ? 'hidden md:grid md:grid-cols-[72px_minmax(0,1fr)] gap-4'
    : 'hidden md:grid md:grid-cols-[240px_minmax(0,1fr)] gap-4'
);

export const shouldShowNodePropertyPopover = ({ selectedNode, isDesktop }) => (
  Boolean(selectedNode && isDesktop)
);
