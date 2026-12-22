/** The page's own scale (the text-size setting zooms the whole page): rectangles come back
 *  scaled by it, positions inside the page don't, so a rectangle is divided by it. */
export const pageZoom = (): number => Number.parseFloat(document.documentElement.style.zoom) || 1;
