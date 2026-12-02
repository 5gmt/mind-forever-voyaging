import { createRoot } from "react-dom/client";
import PrismEdition from "../../../app/PrismEdition";
import type { FirstReviewHistoryScope } from "../../../app/first-review-presentation";

// Only the controlled page supplies scopes. The normal Next page has no scope producer until R4.
const scopes = new WeakMap<Document, Map<string, FirstReviewHistoryScope>>();
Object.assign(window, {
  supplyReviewScope(document: Document, scope: FirstReviewHistoryScope) {
    const byInput = scopes.get(document) ?? new Map<string, FirstReviewHistoryScope>();
    byInput.set(scope.input.id, scope);
    scopes.set(document, byInput);
  },
});
createRoot(document.getElementById("root")!).render(<PrismEdition readFirstReviewScope={({ document, session, presentation }) => {
  const id = presentation?.lines[presentation.terminalLine]?.id;
  const scope = id && scopes.get(document)?.get(id);
  return scope && scope.input.session === session ? scope : null;
}} />);
