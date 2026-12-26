import { customerWorkReturnHash, serializeLogsRunAddress, serializeRecipeRunsAddress } from '../shell/route.js';
/** The server's saved anchor is the only identity used for an approval link. */
export const setCustomerReviewLink = (doc: Document, link: HTMLElement, runId: string | undefined, fallback: string): void => {
    link.hidden = !runId;
    if (!runId) {
        link.removeAttribute('href');
        return;
    }
    const returnToReception = customerWorkReturnHash(doc.defaultView?.location?.hash ?? '') ?? customerWorkReturnHash(fallback);
    link.setAttribute('href', serializeLogsRunAddress({ runId, ...(returnToReception ? { returnToReception } : {}) }));
};
/** A review that has ended still names its run. An older server does not: then the runs of that review's workflow. */
export const setEndedReviewLink = (doc: Document, link: HTMLElement, runId: string | undefined, recipeId: string, fallback: string): void => {
    if (runId) setCustomerReviewLink(doc, link, runId, fallback);
    else link.setAttribute('href', serializeRecipeRunsAddress(recipeId));
};
