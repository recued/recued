import type { CustomerFollowupQueue } from '@recued/contracts';
import { mountCustomerAccountPaymentReminders } from './customer-account-payment-reminders.js';
import type { CustomerJobsPanelOptions } from './customer-jobs-panel.js';
import { trackCustomerWorkspaceFocus } from './customer-workspace-focus.js';
import { CUSTOMER_FOLLOWUP_WORKSPACE_STYLES } from './followups-abuse-styles.js';
import { mountQuoteCompletionReminders } from './quote-completion-reminders.js';
import { mountQuotePaymentReminders } from './quote-payment-reminders.js';
import { mountQuoteSignoffReminders } from './quote-signoff-reminders.js';

const queues = [
    { id: 'signoff', label: 'Sign-offs', mount: mountQuoteSignoffReminders },
    { id: 'completion', label: 'Completions', mount: mountQuoteCompletionReminders },
    { id: 'payment', label: 'Invoice payments', mount: mountQuotePaymentReminders },
    { id: 'account-payment', label: 'Account payments', mount: mountCustomerAccountPaymentReminders },
] as const satisfies readonly { id: CustomerFollowupQueue; label: string; mount: unknown }[];

export const mountCustomerFollowupsWorkspace = ({
    host, document: doc, conn, reminders, queue = 'signoff',
}: Pick<CustomerJobsPanelOptions, 'host' | 'document' | 'conn' | 'reminders'> & {
    /** The queue it opens on: the one its address names. */
    queue?: CustomerFollowupQueue;
}) => {
    const root = doc.createElement('section');
    root.setAttribute('data-customer-followups-workspace', '');
    host.appendChild(root);
    root.addEventListener('pointerdown', event => {
        for (const menu of root.querySelectorAll<HTMLDetailsElement>('[data-followup-row-menu][open]')) {
            if (!menu.contains(event.target as Node)) menu.open = false;
        }
    });
    const style = doc.createElement('style');
    style.textContent = CUSTOMER_FOLLOWUP_WORKSPACE_STYLES;
    root.appendChild(style);
    const heading = doc.createElement('h2');
    heading.textContent = 'Customer follow-ups';
    heading.tabIndex = -1;
    root.appendChild(heading);
    if (!reminders) {
        const message = doc.createElement('p');
        message.textContent = 'Connect Mail to prepare follow-up emails.';
        root.appendChild(message);
        return { dispose: () => root.remove() };
    }

    const tablist = doc.createElement('div');
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('aria-label', 'Follow-up queues');
    root.appendChild(tablist);
    const mailHost = doc.createElement('div');
    mailHost.setAttribute('data-followup-mail-host', '');
    type Panel = Pick<ReturnType<typeof mountQuoteSignoffReminders>,
        'dispose' | 'update' | 'hasOpenEmail' | 'hasUnsavedChanges' | 'hasInFlightWork'>;
    const panels: Panel[] = [];
    const views = queues.map(({ id, label, mount }, index) => {
        const tab = doc.createElement('button');
        tab.type = 'button';
        tab.id = 'recued-followup-tab-' + id;
        tab.setAttribute('role', 'tab');
        tab.textContent = label;
        const description = doc.createElement('span');
        description.id = tab.id + '-status';
        description.hidden = true;
        const indicator = doc.createElement('span');
        indicator.setAttribute('data-followup-tab-indicator', '');
        indicator.setAttribute('aria-hidden', 'true');
        indicator.hidden = true;
        tab.append(indicator, description);
        tablist.appendChild(tab);

        const content = doc.createElement('section');
        content.id = 'recued-followup-panel-' + id;
        content.setAttribute('role', 'tabpanel');
        content.setAttribute('data-customer-followup-group', id);
        content.setAttribute('aria-labelledby', tab.id);
        tab.setAttribute('aria-controls', content.id);
        root.appendChild(content);
        tab.addEventListener('click', () => activate(index));
        tab.addEventListener('keydown', event => {
            let target: number;
            switch (event.key) {
                case 'ArrowLeft': target = (index + queues.length - 1) % queues.length; break;
                case 'ArrowRight': target = (index + 1) % queues.length; break;
                case 'Home': target = 0; break;
                case 'End': target = queues.length - 1; break;
                default: return;
            }
            event.preventDefault();
            activate(target);
        });

        let panel: Panel | undefined;
        let readFailed = false;
        const updateTab = () => {
            const dirty = panel?.hasUnsavedChanges() === true;
            const status = [
                readFailed ? 'Could not load this queue. Open it to retry.' : '',
                dirty ? 'Unsaved edits in this queue.' : '',
            ].filter(Boolean).join(' ');
            indicator.hidden = !status;
            indicator.toggleAttribute('data-followup-tab-error', readFailed);
            indicator.textContent = readFailed ? '!' : '•';
            description.textContent = status;
            if (status) tab.setAttribute('aria-describedby', description.id);
            else tab.removeAttribute('aria-describedby');
        };
        panel = mount({
            ...reminders, host: content, document: doc, conn,
            onStateChanged: updateTab,
            queueView: {
                mailHost,
                onReadFailure: failed => {
                    readFailed = failed;
                    updateTab();
                },
            },
            canReviewEmail: () => panels.every(other =>
                other === panel || !other.hasOpenEmail() && !other.hasInFlightWork() && !other.hasUnsavedChanges()),
        });
        panels.push(panel);
        updateTab();
        return { tab, content };
    });
    root.appendChild(mailHost);

    function activate(index: number, focus = true) {
        views.forEach(({ tab, content }, candidate) => {
            const selected = candidate === index;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            content.hidden = !selected;
        });
        if (focus) views[index]!.tab.focus({ preventScroll: true });
    }
    activate(queues.findIndex(({ id }) => id === queue), false);
    const focusOwner = trackCustomerWorkspaceFocus(doc);
    const ownsInitialFocus = focusOwner.capture();
    doc.defaultView?.requestAnimationFrame(() => {
        if (!root.isConnected || !ownsInitialFocus()) return;
        const pane = root.closest<HTMLElement>('[data-recued-webclient-content]');
        if (pane) pane.scrollTop = 0;
        heading.focus({ preventScroll: true });
    });

    return {
        update: () => panels.forEach(panel => panel.update()),
        hasUnsavedChanges: () => panels.some(panel => panel.hasUnsavedChanges() || panel.hasOpenEmail()),
        hasInFlightWork: () => panels.some(panel => panel.hasInFlightWork()),
        dispose: () => {
            focusOwner.dispose();
            panels.forEach(panel => panel.dispose());
            root.remove();
        },
    };
};
