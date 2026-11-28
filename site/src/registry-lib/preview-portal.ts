// Site only. A pattern preview runs inside a shadow root, and a menu that
// Radix would put on document.body must stay inside that root to keep its
// styles. The site's copies of the overlay components read this context.
import { createContext, useContext } from 'react';

export const PreviewPortalContext = createContext<HTMLElement | null>(null);
export const usePreviewPortal = () => useContext(PreviewPortalContext) ?? undefined;
