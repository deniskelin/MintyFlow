import type { AppTransitionCause } from './routing/app-router';
import type { ScreenKey } from './routing/screen-route';

/** The first document load must leave focus on the page so Tab starts at the skip link. */
export function initialDocumentFocusSuppressed(routeKey: ScreenKey, transitionCause: AppTransitionCause): boolean {
  return routeKey === 'home' && transitionCause === 'initial';
}
