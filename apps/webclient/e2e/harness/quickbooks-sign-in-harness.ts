/** The connection form for QuickBooks, with the browser's own windows and messages: nothing stands in for them. The server's part is made up. */
import type { ConnectionView } from '@recued/contracts';
import { CONNECTIONS_PAGE_STYLES } from '@recued/ui-shared';
import {
  mountConnectionsEnrollPanel,
  type ConnectionsCompleteVendorOAuthCaller,
} from '../../src/settings/connections-enroll-panel.js';

const style = document.createElement('style');
style.textContent = CONNECTIONS_PAGE_STYLES;
document.head.appendChild(style);

const exchanges: Array<Parameters<ConnectionsCompleteVendorOAuthCaller>[0]> = [];
const rows: ConnectionView[] = [];
const unused = async (): Promise<never> => { throw new Error('This fixture does not save.'); };

mountConnectionsEnrollPanel({
  host: document.querySelector<HTMLElement>('#root')!,
  document,
  initialVendor: 'quickbooks',
  runList: async () => ({ connections: rows }),
  runEnroll: unused,
  runUpdate: unused,
  runDelete: unused,
  runProbe: unused,
  runCompleteVendorOAuth: async (args) => {
    exchanges.push(args);
    return {
      refresh_token: 'fixture-refresh',
      granted_scopes: [],
      instance_url: `https://quickbooks.api.intuit.com/v3/company/${args.realm_id ?? 'none'}`,
    };
  },
});

const api = { exchanges };
Object.assign(window, { __quickbooks: api });
declare global { interface Window { __quickbooks: typeof api } }
