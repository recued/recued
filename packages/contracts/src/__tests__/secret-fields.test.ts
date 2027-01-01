/** What an approval hides by its name: one rule for one call and for several (the owner, 2026-12-26, of a yes for two calls that
 *  showed their passwords, in the message too: "go ahead"). Every secret here is made up. */
import { describe, expect, it } from 'vitest';
import {
  answerWithoutSecrets, callWithoutSecrets, holdsHiddenNote,
  approvalHides, batchItemsPlainLister, HIDDEN_SECRET_VALUE, heldArgsPreview, hidesAValue, isSecretShapedKey, readArgPath, renderBatchItemsBlock, summarizeArgsPreview, withHiddenValuesShown,
  withoutSecrets, withoutSecretsOf,
} from '../index.js';

const HIDDEN = JSON.stringify(HIDDEN_SECRET_VALUE);
/** In two parts: the release's search for secrets stops at the line that begins one. */
const BEGINS_A_KEY = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');

describe('a name that looks like a secret', () => {
  it.each(['password', 'body.client_secret', 'api_key', 'apiKey', 'headers.Authorization', 'access_token', 'pin', 'card_cvv', 'body.security_code', 'private_key', 'cookies',
    // Everything in a group of that name: a till's four PINs, and an address that holds a password.
    'body.passcodes.adminMenuPin', 'secrets.database_url', 'credentials.0.id', 'otp.code', 'pin.value',
  ])('%s is one', (key) => expect(isSecretShapedKey(key)).toBe(true));
  it.each(['secret_name', 'token_id', 'password_hint', 'webhook_url', 'opinion', 'spin', 'title', 'body.ticket_content_pin.content_id', 'bank_authorisations.links.billing_request', '',
  ])('%s is none', (key) => expect(isSecretShapedKey(key)).toBe(false));
});

describe('a value without its secrets', () => {
  it('hides a secret under its own name, in a list and in a group, and leaves a blank one blank', () => {
    expect(withoutSecrets('api_key', 'made-up')).toBe(HIDDEN_SECRET_VALUE);
    expect(withoutSecrets('secrets', ['made-up'])).toBe(HIDDEN_SECRET_VALUE);
    expect(withoutSecrets('pin', 1234)).toBe(HIDDEN_SECRET_VALUE);
    expect(withoutSecrets('accounts', [{ name: 'Mia', password: 'made-up' }, { name: 'Ada', password: '' }]))
      .toEqual([{ name: 'Mia', password: HIDDEN_SECRET_VALUE }, { name: 'Ada', password: '' }]);
    for (const blank of [null, undefined, '', '  ', [], {}]) expect(withoutSecrets('password', blank)).toBe(blank);
  });

  it('reads a record that has a secret\'s name: which article is pinned to which ticket, what a bank authorised', () => {
    const pinned = { content_id: '581', ticket_id: '102', password: 'made-up' }, shown = { ...pinned, password: HIDDEN_SECRET_VALUE };
    for (const [name, value, read] of [['ticket_content_pin', pinned, shown], ['bank_authorisations', [pinned], [shown]],
      ['card_pin', '1234', HIDDEN_SECRET_VALUE], ['Authorization', 'Bearer made-up', HIDDEN_SECRET_VALUE], ['authorizations', ['Bearer made-up'], HIDDEN_SECRET_VALUE],
      ['pin', { value: 1234 }, HIDDEN_SECRET_VALUE], ['card_pin', { value: 1234 }, HIDDEN_SECRET_VALUE], ['authorization', { value: 'Bearer made-up' }, HIDDEN_SECRET_VALUE]] as const) {
      expect(withoutSecrets(`body.${name}`, value), name).toEqual(read);
      expect(withoutSecrets('body', { [name]: value }), name).toEqual({ [name]: read });
      expect(withoutSecrets('body_raw', JSON.stringify({ [name]: value, last: 1 })), name).toBe(JSON.stringify({ [name]: read, last: 1 }));
    }
  });

  it('gives back the very value when there is nothing to hide', () => {
    const value = { a: [{ b: 'c' }], text: '{"n": 9007199254740993}' };
    expect(withoutSecrets('data', value)).toBe(value);
  });

  it('ends at a value that holds itself, and shows no secret there either', () => {
    const value: Record<string, unknown> = { name: 'Mia', password: 'made-up' };
    value.self = [value];
    expect(withoutSecrets('data', value)).toEqual({ name: 'Mia', password: HIDDEN_SECRET_VALUE, self: ['…'] });
  });

  it('⛔ in a text that holds JSON changes the letters of the secret and no other', () => {
    expect(withoutSecrets('body_raw', '{ "id" : 9007199254740993,\n\t"pin":"1234" , "name":"Mia \\u00e9" }')).toBe(`{ "id" : 9007199254740993,\n\t"pin":${HIDDEN} , "name":"Mia \\u00e9" }`);
    // A name written in signs, a whole group, a list, a number, one that is blank, and the same name twice.
    expect(withoutSecrets('body_raw', '{"pass\\u0077ord":"a","secrets":{"x":[1,{"y":2}]},"tokens":[ "a" ],"otp":123456,"api_key":"","otp":7}'))
      .toBe(`{"pass\\u0077ord":${HIDDEN},"secrets":${HIDDEN},"tokens":${HIDDEN},"otp":${HIDDEN},"api_key":"","otp":${HIDDEN}}`);
    // JSON written into a text of a JSON text.
    expect(withoutSecrets('body_raw', JSON.stringify({ payload: '{"n":9007199254740993,"password":"made-up"}' })))
      .toBe(JSON.stringify({ payload: `{"n":9007199254740993,"password":${HIDDEN}}` }));
    for (const text of ['{"password": "made-up"', '[1, 2', 'password: made-up', '{{step.password}}', '"password"', '{}', '[]']) expect(withoutSecrets('body_raw', text)).toBe(text);
  });

  it('⛔ and does so for any JSON, however it is written', () => {
    // A generator that writes a text and, beside it, what an approval should show of it.
    let seed = 20261226;
    const pick = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    const space = (): string => ['', '', ' ', '\n  ', '\t', '\r\n'][pick(6)]!;
    const word = (): string => ['a', 'say "hi"', 'back\\slash', '{', '}]', ':', ',', 'é\u2028', '😀', 'password', '{not json', ''][pick(12)]!;
    const written = (text: string): string => pick(3) === 0 ? `"${[...text].map((sign) => sign.length === 1 ? `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}` : sign).join('')}"` : JSON.stringify(text);
    const names = ['id', '10', 'password', 'api_key', 'token_id', 'data', 'otp', 'a:b', 'x"y', 'client_secret', '2', '__proto__'];
    type Pair = readonly [text: string, shown: string];
    const value = (depth: number): Pair => {
      const kind = pick(depth > 4 ? 4 : 7);
      if (kind === 0) { const text = ['9007199254740993', '-1.50', '1E+3', '0'][pick(4)]!; return [text, text]; }
      if (kind === 1) { const text = ['true', 'false', 'null'][pick(3)]!; return [text, text]; }
      if (kind < 4) { const text = written(word()); return [text, text]; }
      const parts = Array.from({ length: pick(4) }, (): Pair => {
        const [before, between, after, end] = [space(), space(), space(), space()];
        const [text, shown] = value(depth + 1);
        if (kind === 4) return [`${before}${text}${end}`, `${before}${shown}${end}`];
        const name = names[pick(names.length)]!, key = `${before}${written(name)}${between}:${after}`;
        const parsed = JSON.parse(text) as unknown;
        const blank = parsed === null || (typeof parsed === 'string' && parsed.trim() === '') || (typeof parsed === 'object' && Object.keys(parsed).length === 0);
        // A switch and a fraction are no secret under any name.
        const none = typeof parsed === 'boolean' || (typeof parsed === 'number' && !Number.isInteger(parsed));
        return [`${key}${text}${end}`, `${key}${['password', 'api_key', 'otp', 'client_secret'].includes(name) && !blank && !none ? HIDDEN : shown}${end}`];
      });
      const all = (at: 0 | 1): string => parts.map((part) => part[at]).join(',');
      return kind === 4 ? [`[${all(0)}]`, `[${all(1)}]`] : [`{${all(0)}}`, `{${all(1)}}`];
    };
    let hidden = 0;
    for (let i = 0; i < 5_000; i += 1) {
      const [text, shown] = value(0);
      if (!/^[{[]/.test(text)) continue;
      expect(withoutSecrets('body_raw', text), text).toBe(shown);
      if (shown.includes(HIDDEN)) hidden += 1;
    }
    expect(hidden).toBeGreaterThan(500);
  });

  it('reads a very deep or a very long text without giving up on it', () => {
    const deep = `${'['.repeat(3_000)}{"password":"made-up"}${']'.repeat(3_000)}`;
    expect(withoutSecrets('body_raw', deep)).toBe(deep.replace('"made-up"', HIDDEN));
    const long = `{"text":"${'line\\n'.repeat(200_000)}","password":"made-up"}`;
    expect(withoutSecrets('body_raw', long)).toBe(long.replace('"made-up"', HIDDEN));
  });
});

/** The owner, 2026-12-26, asked whether to hide "the value when the name next to it looks like a secret's, or when the action
 *  itself creates a secret", with ordinary variables left readable: "go ahead". */
describe('a value that its call says is a secret', () => {
  /** What an approval shows of a call: each of its fields, asked for as the rows and the lists ask. */
  const shown = (args: Record<string, unknown>, action?: string): string => {
    const hide = withoutSecretsOf(args, action);
    return JSON.stringify(Object.fromEntries(Object.keys(args).map((key) => [key, hide(key, readArgPath(args, key))])));
  };
  const hidden = (args: Record<string, unknown>, action?: string): void => {
    const text = shown(args, action);
    expect(text).not.toContain('sesame');
    expect(text).toContain(HIDDEN_SECRET_VALUE);
    // The same call as a JSON body, and with its fields inside one group, says the same.
    if (!Object.keys(args).some((key) => key.includes('.'))) for (const same of [{ body_raw: JSON.stringify(args) }, { body: args }]) expect(shown(same, action)).not.toContain('sesame');
  };
  const readable = (args: Record<string, unknown>, action?: string): void => {
    expect(shown(args, action)).toBe(JSON.stringify(args));
    expect(shown({ body_raw: JSON.stringify(args) }, action)).toBe(JSON.stringify({ body_raw: JSON.stringify(args) }));
  };

  it.each(['STRIPE_SECRET_KEY', 'STRIPE_KEY', 'DB_PASS', 'DATABASE_PASSWORD_PROD', 'API_KEY_2', 'TOKEN_GITHUB', 'stripeSecretKey', 'X-Api-Key', 'Authorization', 'API key', 'Door code: password',
    'app.stripe.secret', 'Contraseña', 'recovery phrase', '//registry.npmjs.org/:_authToken', 'NEXT_PUBLIC_PASSWORD', 'JWT_SIGNING_KEY', 'secret_key_base',
    'Ocp-Apim-Subscription-Key', 'x-functions-key', 'Guest access code', 'Door PIN', 'gate_code', 'Mot de passe wifi', 'Clave secreta', 'Contrasena_Temporal', 'CLAVE_API_PAGOS', 'Hasło do laboratorium', '教室密碼', 'Пароль', 'Code de déverrouillage', 'session key', 'npm-auth',
  ])('hides what stands beside the name %s, and shows the name', (name) => {
    hidden({ name, value: 'sesame-1' });
    expect(shown({ key: name, value: 'sesame-1' })).toContain(JSON.stringify(name));
  });

  it.each([['NODE_ENV', 'production'], ['MAX_TOKENS', '4096'], ['TOKEN_TTL_SECONDS', '3600'], ['SESSION_COOKIE_NAME', 'visit'], ['PASSWORD_RESET_URL', 'https://example.org/reset'], ['ENABLE_PASSWORD_LOGIN', 'false'],
    ['NEXT_PUBLIC_API_KEY', 'pk-1'], ['CACHE_KEY', 'v2'], ['API_KEY_REQUIRED', 'true'], ['Password policy', 'Reviewed quarterly'], ['Forgot password?', '/help'], ['Work authorization', 'EU citizen'], ['Secretary', 'Ravi'],
    ['Password', 'required'], ['API key', 'None'], ['Enamel pin', 'Blue'], ['Product code', 'A-7'], ['Discount code', 'SPRING'], ['Block code', '4B'], ['Idempotency-Key', 'order-7'], ['Palabra clave', 'jardín'], ['answer-key', 'B'], ['Mot de passe oublié', '/aide'],
    ['data.shared.recipe.meeting-secretary.active.north', 'yes, for March'], ['Reset password', 'Ask at reception'], ['Tokens', '9700'], ['A secret garden', 'Matinee'], ['password', 'password'], ['API key', 'api_key'],
  ])('shows %s: %s', (name, value) => readable({ name, value }));

  it('reads it in the forms that services use, and shows what else stands there', () => {
    // Fields of one body, a list of them, a map of names, a value for each place, a value in a group of its own.
    hidden({ 'body.key': 'STRIPE_SECRET_KEY', 'body.value': 'sesame-1', 'body.target': ['production'] });
    const list = { variables: [{ key: 'DB_PASSWORD', value: 'sesame-1' }, { key: 'NODE_ENV', value: 'production' }] };
    hidden(list);
    expect(shown(list)).toContain('{"key":"NODE_ENV","value":"production"}');
    const map = { env: { STRIPE_KEY: 'sesame-1', NODE_ENV: 'production', PUBLIC_KEY: 'pk-1' } };
    hidden(map);
    expect(shown(map)).toContain('"NODE_ENV":"production","PUBLIC_KEY":"pk-1"');
    const places = { key: 'API_TOKEN', values: [{ context: 'preview', value: 'sesame-1' }, { context: 'dev', value: 'sesame-2' }] };
    hidden(places);
    expect(shown(places)).toContain('preview');
    const grouped = { name: 'API_KEY', value: { secure: true, value: 'sesame-1' } };
    hidden(grouped);
    expect(shown(grouped)).toContain('"secure":true');
    // A name that stands in the call's address, over a body that has none.
    for (const body of [{ 'body.value': 'sesame-1' }, { body: { value: 'sesame-1' } }, { body_raw: '{"value":"sesame-1"}' }]) {
      const args = { project: 'maple', env_var_name: 'DEPLOY_TOKEN', ...body };
      expect(shown(args)).not.toContain('sesame');
      expect(shown(args)).toContain('DEPLOY_TOKEN');
    }
    // What the service is told of it: its kind, or that it is one. A change to one field, as JSON Patch writes it.
    hidden({ name: 'token_url', text: 'sesame-1', type: 'secret_text' });
    hidden({ name: 'LEDGER', value: 'sesame-1', is_secret: true });
    hidden({ changes: [{ op: 'replace', path: '/client_secret', value: 'sesame-1' }] });
    hidden({ changes: [{ op: 'replace', path: '/fields/doorAccessCode/en-US', value: 'sesame-1' }] });
    readable({ changes: [{ op: 'replace', path: '/fields/title/en-US', value: 'Rose Room' }] });
    // 2026-12-26 — the same one level away: of a list, by the name in the address, and beside the group that holds the value.
    hidden({ evs: [{ key: 'WORKER_NOTE', value: 'sesame-1' }], type: 'sensitive', target: ['production'] });
    hidden({ value: 'sesame-1', is_secret: true });
    hidden({ key: 'STRIPE_SECRET_KEY', data: { value: 'sesame-1', place: 'staging' } });
    // …of the group, and not of a list, of what has a name of its own, or of a group beside the value it was said of.
    readable({ key: 'STRIPE_SECRET_KEY', places: [{ value: 'staging' }] });
    expect(shown({ env_key: 'STRIPE_SECRET_KEY', body: { key: 'NODE_ENV', value: 'production' } })).toContain('production');
    const flagged = { type: 'secret', value: 'sesame-1', place: { value: 'staging' } };
    hidden(flagged);
    expect(shown(flagged)).toContain('staging');
    // A number, where a secret can be one.
    expect(shown({ rows: [{ name: 'Door code', value: 4711 }, { name: 'API token', value: 12 }] })).toBe(JSON.stringify({ rows: [{ name: 'Door code', value: HIDDEN_SECRET_VALUE }, { name: 'API token', value: 12 }] }));
    expect(shown({ data_store_record: 'SHIPPER_CLIENT_SECRET', body_raw: '{"value":"sesame-1","place":"staging"}' })).toMatch(/SHIPPER_CLIENT_SECRET.*Hidden.*staging/u);
    expect(shown({ key: 'door_pin', 'body.custom_attribute': { value: 'sesame-1' } })).not.toContain('sesame');
    // …and only by a name of one word, for a group: this is a task, and its fields are its own.
    readable({ name: 'Get the API key', fields: [{ id: 'f7', value: 'High' }], status: { value: 'open' } });
    readable({ project: 'secret-santa', body: { name: 'CITY', value: 'Rome' } });
    // …nor by its id or its title: a record's own fields, and an item's columns.
    readable({ id: 'guest-wifi-password', values: { title: 'Change it before they come', floor: '2' } });
    for (const columns of ['{"status":"Open"}', [{ field: 'Status', value: 'Open' }], { status: 'Open' }]) readable({ itemName: 'Leaked API token', columnValues: columns });
    hidden({ name: 'Door codes', values: ['sesame-1', 'sesame-2'] });
    hidden({ name: 'DB_PASSWORD', values: { production: 'sesame-1', staging: 'sesame-2' } });
    // The columns of a table, and what Grafana keeps encrypted.
    hidden({ rows: [{ cells: [{ column: 'Guest access code', value: 'sesame-1' }, { column: 'Entrance', value: 'North' }] }] });
    hidden({ custom_fields: [{ id: 'door_code', value: 'sesame-1' }, { id: 'floor', value: '2' }] });
    expect(shown({ env_name: 'staging', tag_name: 'PRINT_AUTH_TOKEN', body_raw: '{"value":"sesame-1"}' })).toMatch(/^(?!.*sesame).*staging.*PRINT_AUTH_TOKEN/u);
    const grafana = { jsonData: { httpHeaderName1: 'Authorization' }, secureJsonData: { httpHeaderValue1: 'sesame-1', tlsClientCert: 'shown to all' } };
    hidden(grafana);
    expect(shown(grafana)).toContain('shown to all');
    hidden({ type: 'api_key', key: 'sesame-1' });
    readable({ type: 'api_key', key: 'X-Api-Key', in: 'header' });
    // A certificate's key, whatever the certificate is called.
    hidden({ cert: 'shown to all', key: 'sesame-1' });
    readable({ title: 'Studio laptop', key: 'ssh-ed25519 AAAA' });
  });

  /** Real services' names (codex1's answer key, 2026-12-26). Until then the same words were hidden beside a value and shown as a field's own. */
  it.each(['signingKey', 'importKey', 'vendorAccessKey', 'service_key', 'licenseKey', 'X-Auth-Key', 'DD-APPLICATION-KEY', 'tlsClientKey', 'continuation-key', 'accessCode', 'cf_guest_access_code', 'Door code', '-login_code-', 'ONE_TIME_CODE', 'tfaCode',
    'inviteCode', 'testUserPwd', 'eu-vpn-psk', 'Senha provisória', 'entryPin', 'garagePin', 'Studio PIN', 'Guest PIN', 'DOORPIN', 'support_pin_code', 'locker_combination', 'kerberos_ticket', 'deploy-pat', 'npm-auth', 'contraseña del wifi',
  ])('hides what is in a field called %s', (name) => {
    hidden({ visit: { [name]: 'sesame-1', room: 'Cedar' } });
    expect(shown({ [name]: 'sesame-1', room: 'Cedar' })).toBe(JSON.stringify({ [name]: HIDDEN_SECRET_VALUE, room: 'Cedar' }));
    // A setting that says whether there is one, and one that nobody has filled in.
    readable({ [name]: true, room: 'Cedar' });
    readable({ [name]: '', room: 'Cedar' });
  });

  it('shows what is in a field whose name only sounds like it', () => {
    readable({ session_key: '2026-10-27-pm', source_shared_key: 'recipe.leads.7', account_key: 'north', application_key: 'shop', public_key: 'pk-1', projectKey: 'SHOP', issue_key: 'SHOP-7', product_code: 'A-7', coupon_code: 'SPRING', country_code: 'IT', postal_code: '00100',
      pin_code: '560001', zipcode: '97201', registration_code: '1234-5678', code: 'ST', hash: '9f2', key: 'north', auth: 'basic', tls_auth: true, Pat: 'Kitchen', shopping: 'Tuesday', access_key_id: 'AK-7', importKeyId: 'store-signing-01', signing_key_url: 'https://example.org' });
    // A feature-flag service calls a kind of connection its "integration key". Elsewhere a group of settings has one that signs in.
    expect(shown({ integrationKey: 'jira', 'body.integrationKey': 'jira' })).not.toContain('Hidden');
    hidden({ type: 'pagerduty', settings: { integrationKey: 'sesame-1', severity: 'critical' } });
    // A pinned article is no PIN.
    readable({ ticket_content_pin: { content_id: 82419, locale: 'en-US' } });
  });

  it('hides what goes into an action that makes a secret, and shows what is said about it', () => {
    for (const [action, value] of [['recued-core.vault-pack.secret.create', 'value'], ['recued-core.x.apps.post_secrets', 'payload'], ['recued-core.x.stacks.encrypt_value', 'plaintext'],
      ['recued-core.x.create_a_webhook_signing_secret', 'value'], ['core.x.secrets.update_a_user_secret', 'content']] as const) {
      hidden({ [value]: 'sesame-1', name: 'ledger', description: 'For the shop', tags: [{ key: 'team', value: 'north' }] }, action);
      expect(shown({ [value]: 'sesame-1', name: 'ledger', description: 'For the shop', tags: [{ key: 'team', value: 'north' }] }, action)).toMatch(/ledger.*For the shop.*team.*north/u);
      // The very same call of any other action.
      readable({ [value]: 'open 9 to 5', name: 'ledger' }, 'recued-core.secret-shop.page.create');
    }
    // A secret of several variables.
    expect(shown({ name: 'billing', data: { INPUT_A: 'sesame-1', INPUT_B: 'sesame-2' } }, 'recued-core.x.secrets.post_projects_secrets')).toMatch(/^(?!.*sesame).*billing.*INPUT_A.*INPUT_B/u);
    // Signing in elsewhere: what is a secret there has a name of its own, and which account it is stays readable.
    const account = { name: 'Ledger', type: 'postgres', data: { host: 'db.example.org', user: 'mia', password: 'sesame-1' } };
    hidden(account, 'recued-core.n8n.credential.create');
    expect(shown(account, 'recued-core.n8n.credential.create')).toMatch(/db\.example\.org.*mia/u);
    // One that only reads, removes or labels a secret makes none.
    for (const action of ['secret.delete', 'secret.labels.update', 'security.scan_secrets']) readable({ value: 'north' }, `recued-core.x.${action}`);
  });

  it('leaves alone what only looks alike', () => {
    readable({ title: 'Secret Santa kits', value: 860, currency: 'GBP' });
    readable({ type: 'TXT', name: '_token.example.org', value: 'desk=west', ttl: 3600 });
    // A note that only some may read: its switch says nothing of a name.
    expect(shown({ value: 'Second interview on Tuesday.', secret: true })).toContain('Second interview on Tuesday.');
    readable({ options: [{ label: 'API key', value: 'api_key' }, { label: 'Password', value: 'password' }] });
    readable({ slug: 'password-reset', title: 'Reset your password', content: 'Open the door code page.' });
    readable({ name: 'Password', value: null, note: 'to come' });
    expect(withoutSecrets('passcodes.side', '')).toBe('');
    readable({ name: 'Sessions with a token', value: 12 });
  });

  /** The owner, 2026-12-26, of settings that were hidden only because of their names, such as GitHub's switch for its secret
   *  scanning: "go ahead" with showing them again. By what the value is, or by the last word of the name, where that leaves no doubt. */
  it('shows a setting that only sounds like a secret', () => {
    readable({ secret_scanning: 'disabled', secret_scanning_push_protection: 'not_set', secret_protection: 'enabled', secret_scanning_enabled_for_new_repositories: false,
      secret_scanning_delegated_bypass_options: { reviewers: [{ reviewer_id: 4, reviewer_type: 'TEAM' }] }, secret_scanning_push_protection_custom_link: 'https://handbook.example/keys' });
    // A switch, a word that switches, an amount, a day.
    readable({ showSecrets: true, delete_passwords: false, serviceToken: true, api_key_required: true, SecurityCode: true, client_secret: false });
    readable({ secretSharing: 'off', api_token_access: 'not allowed'.slice(4), refresh_token: 'None' });
    readable({ max_tokens: 4096, tokenLimit: 8192, password_min_length: 14, costPerInputToken: 0.000003, api_key_ttl: 3600, generationTokens: { input: 812, output: 95 }, completion_tokens_details: { reasoning_tokens: 12, text_tokens: 80 } });
    // A variable's value is always a text.
    readable({ OPENAI_MAX_TOKENS: '4096', tokens_used: '4820', tokenBalance: 1250, WAREHOUSE_SECRET_ROTATION_DAYS: '90', PASSWORD_MAX_AGE: ' 30 ', PIN_ATTEMPTS: '3', COST_PER_TOKEN: '0.002' });
    // In other languages it is said first. ⛔ Not "Contraseña de Máxima".
    readable({ 'Longueur minimale du mot de passe': '18', 'Duración del token en minutos': '55', 'Limite mensile di token': '1500000', 'Cantidad máxima de secretos': '350', 'Taille maximale du cookie en octets': 3584, 'Longitud del PIN': '6', private_key_bits: '3072' });
    readable({ key: 'Longueur du mot de passe', value: 18 });
    readable({ passwordResetTitle: 'Request a new password', token_label: 'Shop', secret_description: 'Signs what the shop sends' });
    readable({ passwordExpiration: '2027-04-15T00:00:00Z', lastPasswordChange: '2026-11-06', token_expires_on: '2027-01-01' });
    // What is said about one, a sign-in without one, the mark of a retry, whom a mail goes to.
    readable({ authorisation_source: 'telephone', authorization_method: 'chip', productionSecretPolicy: 'on', token_prefix: 'sk-7', token_endpoint: 'https://shop.example/token', password_strength: 'strong' });
    readable({ accessTokenScopes: ['calendar.read', 'rooms.list'], apiKeyAllowedRoles: ['reader'], credentialProvider: 'workload-identity', cookie_notice_language: 'fr-CA', 'Work authorization status': 'Verified', SESSION_COOKIE_DOMAIN: 'shop.example' });
    readable({ serviceToken: 'not_set' }); readable({ key: 'DEPLOY_API_KEY_SOURCE', value: 'vault' });
    readable({ passwordless: 'email', secretless_auth_enabled: true, 'Idempotency-Token': '6eaef819-e044-4f2a-83f2-1c6fa0034dba', include_email_tokens: ['mia@example.org'] });
  });

  it('⛔ and hides what may be one all the same', () => {
    const still = (args: Record<string, unknown>): void => { for (const [name, value] of Object.entries(args)) expect(shown({ [name]: value }), name).toBe(JSON.stringify({ [name]: HIDDEN_SECRET_VALUE })); };
    // A person's own password can be any word and a PIN any number. So can a code that a service calls a token.
    still({ password: 'off', passcode: 'none', pin: 1234, otp: 482913, cvv: 123, token: 482913, verification_code: 200, tokens: { mia: 482913 }, password_2: 'enabled', newPassword1: 'enabled', password_confirmation: 'off' });
    still({ tokens: '482913', exchange_rate_token: 482913, rate_limit_token: '482913', password_used: '4821', 'Contraseña de Máxima': '4821', 'Total override code': '057263', 'Código de acceso fuera de horario': '026481', 短信验证码: '671803', 'Codice giornaliero di accesso': '02957', 'Code de sécurité pour modifier le tarif': '806427', 'Password Max': '4821', max_password: 4821, max_tokens: 'sesame-1', tokens_used: '4820-1' });
    // One of the harmless words, and more than that in it.
    still({ secret_scanning_token: 'sesame-1', password_change: 'sesame-1', authorization_header: 'sesame-1', secret_policy_key: 'sesame-1', tokenValue: 'sesame-1', email_token: 'sesame-1', include_email_tokens: ['mia@example.org', 'sesame-1'], token_date: 'sesame-1' });
    // "The full token or token prefix", as one service describes it.
    still({ token_prefix: 'sesame-with-no-digits-in-it' }); still({ token_prefix: 'sesame-abcdefghijklm' }); still({ token_source: 'sesame-1234567890123' }); still({ pinDigits: '8937' });
    // One count says nothing about what stands beside it.
    still({ generationTokens: { input: 812, guest: 'sesame-1' } });
    still({ credentialProvider: 'Bearer a1b2c3d4e5f6a7b8c9d0e1f2', privateKeySource: `${BEGINS_A_KEY}\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\nggSjAgEAAoIB\n-----END PRIVATE KEY-----`, CVV2: 724, CVC2: 'sesame-2' });
    still({ token_prefix: 'a1b2c3d4e5f6a7b8c9d0e1f2', token_source: 'a1b2c3d4e5f6a7b8c9d0e1f2', accessTokenScopes: ['calendar.read', 'a1b2c3d4e5f6a7b8c9d0e1f2'] });
    // ⛔ A group of settings: one of them can be the first password of whoever is new. 2026-12-26: a first version of this showed it.
    still({ passwordPolicy: { minimumLength: 14, initialValue: 'sesame-1' }, authorization_policy: { scope: 'invoices.read', bearerValue: 'sesame-1' }, token_scopes: [{ name: 'read', text: 'sesame-1' }] });
    expect(withoutSecrets('passwordPolicy.initialValue', 'sesame-1')).toBe(HIDDEN_SECRET_VALUE);
    // Typed in by somebody, and at a time of day.
    still({ cvvInput: 736, pinConfirmation: 649281, voiceMailPinRepeat: 718392, sms_otp_input: 594861, 'security-code-after-hours': 864953 });
    // A secret inside a group that may be read.
    hidden({ secret_scanning_options: { reviewers: [{ reviewer_id: 4, access_token: 'sesame-1' }] } });
    hidden({ token_policy: { days: 30, client_secret: 'sesame-1' } });
  });

  it('knows what one service calls by a secret\'s name, and reads it nowhere else', () => {
    const filled = { tokens: [{ name: 'Client.Company', value: 'North Depot' }, { name: 'Plan.Price', value: '17500' }] };
    const read: ReadonlyArray<readonly [service: string, args: Record<string, unknown>]> = [['pandadoc', filled], ['pandadoc-document-workflows', filled], ['stripe-issuing', { authorization: 'iauth_1Birch421' }], ['stripe-issuing', { token: 'intok_1Birch421' }],
      ['stripe-subscriptions-catalog', { shipping_rate_token: 'shr_1Birch421' }], ['square-payments-checkout', { version_token: 'vP4BCz9JvGQf8S0' }], ['klarna', { merchant_urls: { authorization: 'https://shop.example/paid' } }],
      ['brex-budgets', { authorization_visibility: 'PUBLIC' }], ['brex-budgets', { authorization_visibility: 'PRIVATE', authorization_settings: { base_limit: { amount: 250000, currency: 'USD' }, authorization_type: 'HARD', rollover_refresh_rate: 'OFF' } }], ['accounting-quickbooks', { SyncToken: '17' }], ['accounting-quickbooks', { SyncToken: 17 }], ['accounting-quickbooks', { SyncToken: '123456789' }],
      ['vercel-account-security', { tokenClaims: { team: 'Shop' } }], ['vercel-delivery-runtime', { oidcTokenConfig: { enabled: true, issuerMode: 'team' }, passwordProtection: { deploymentType: 'preview' } }], ['elasticsearch-security', { api_key: { name: 'reports', expiration: '30d' }, 'security-tokens': { 'index.number_of_replicas': 2 } }]];
    for (const [service, args] of read) {
      readable(args, `recued-core.${service}.thing.create`);
      expect(shown(args, 'recued-core.other.thing.create'), service).toContain(HIDDEN_SECRET_VALUE);
      expect(shown(args), service).toContain(HIDDEN_SECRET_VALUE);
    }
    // ⛔ There, too, only in the form that is none, and never a secret inside.
    for (const [service, args] of [['brex-budgets', { authorization_visibility: 'sesame-1' }], ['accounting-quickbooks', { SyncToken: 'sesame-1' }], ['brex-budgets', { authorization_settings: { password: 'sesame-1' } }], ['stripe-issuing', { authorization: 'Bearer sesame-1' }], ['stripe-issuing', { token: 'sesame-1' }], ['klarna', { authorization: 'sesame-1' }], ['pandadoc', { tokens: ['sesame-1'] }], ['pandadoc', { token: 'sesame-1' }], ['vercel', { tokenClaims: 'sesame-1' }],
      ['pandadoc', { tokens: [{ name: 'Account.Password', value: 'sesame-1' }] }], ['vercel', { passwordProtection: { deploymentType: 'all', password: 'sesame-1' } }], ['elasticsearch', { api_key: { name: 'reports', metadata: { password: 'sesame-1' } } }]] as const) hidden(args, `recued-core.${service}.thing.create`);
  });

  it('⛔ whatever stands beside it, one with a secret\'s own name is hidden', () => {
    for (const beside of [{}, { name: 'NODE_ENV' }, { key: 'city', value: 'Rome' }, { type: 'plain', secret: false }, { cert: 'x' }, { op: 'add', path: '/city' }]) {
      hidden({ ...beside, client_secret: 'sesame-1' });
      hidden({ ...beside, passcodes: { side: 'sesame-1' } });
    }
  });

  /** codex5 read the finished rule and tried to break it. */
  it('⛔ reads any call to its end', () => {
    // A field "body" beside its own fields, a name that every object has, a list that holds itself, one deeper than anybody reads.
    expect(shown({ body: 'x', 'body.key': 'DB_PASSWORD', 'body.value': 'sesame-1' })).not.toContain('sesame');
    expect(withoutSecrets('body', JSON.parse('{"__proto__":{"key":"DB_PASSWORD","value":"sesame-1"}}'))).toEqual(JSON.parse(`{"__proto__":{"key":"DB_PASSWORD","value":${HIDDEN}}}`));
    const itself: unknown[] = ['sesame-1'];
    itself.push(itself);
    expect(shown({ key: 'DB_PASSWORD', value: itself })).not.toContain('sesame');
    let deep: unknown = { password: 'sesame-1' };
    for (let level = 0; level < 5_000; level += 1) deep = { deep };
    expect(shown({ body: deep })).not.toContain('sesame');
  });

  it('⛔ takes only a text for a name: a part that is called "toString" stops no approval', () => {
    const odd: unknown = JSON.parse('{"toString":"x"}');
    for (const args of [{ name: odd, value: 'open' }, { name: [odd], value: 'open' }, { list: [{ key: odd, value: 'open' }] }, { patch: [{ op: 'add', path: odd, value: 'open' }] }]) expect(shown(args)).toContain('open');
  });

  it('⛔ reads each value for itself where a name comes twice', () => {
    const text = '{"key":"DB_PASSWORD","value":"sesame-1","value":"sesame-2"}';
    expect(withoutSecrets('body_raw', text)).toBe(`{"key":"DB_PASSWORD","value":${HIDDEN},"value":${HIDDEN}}`);
    expect(withoutSecrets('body_raw', '{"key":"DB_PASSWORD","value":"sesame-1","key":"CITY"}')).not.toContain('sesame');
  });
});

/** One call's values, each secret with a text of its own, so that a test can say none of them is there. */
const call = (n: string) => ({
  title: `Till ${n}`, password: `sesame-${n}`, token_id: `t-${n}`, empty_secret: '',
  passcodes: { adminMenuPin: `pin-${n}` }, value: { api_key: `key-${n}`, name: `Mia ${n}` },
  headers: { Authorization: `Bearer made-up-${n}` }, list: [{ client_secret: `inner-${n}`, city: `Rome ${n}` }],
  body_raw: `{"id": 9007199254740993, "otp": "otp-${n}", "note": "Note ${n}"}`,
});
const SECRETS = ['sesame-', 'pin-', 'key-', 'made-up-', 'inner-', 'otp-'];
const none = (text: string) => { for (const secret of SECRETS) expect(text).not.toContain(secret); };

describe('several calls in one approval', () => {
  const items = ['1', '2'].map((n) => ({ summary: summarizeArgsPreview(call(n)), args_preview: call(n) }));
  const lists = { 'the card\'s text': renderBatchItemsBlock(items, undefined, undefined, undefined, 4_096), 'a message': batchItemsPlainLister(items)(4_096) };

  it.each(Object.entries(lists))('%s names each secret and shows none, and everything else', (_where, text) => {
    none(text);
    for (const said of ['Till 1', 'Till 2', 't-1', 't-2', 'Mia 1', 'Rome 2', '9007199254740993', 'Note 1', 'Note 2']) expect(text).toContain(said);
    expect(text.split(HIDDEN_SECRET_VALUE)).toHaveLength(13);
    expect(text).toMatch(/empty_secret: \(empty\)|Empty: Empty secret/);
  });

  it('⛔ says that they share a secret only when it is the same', () => {
    const two = (a: string, b: string) => renderBatchItemsBlock([a, b].map((password, i) => ({ summary: '', args_preview: { n: i, password } })));
    expect(two('sesame-1', 'sesame-1')).toContain(`All 2 share: password: ${HIDDEN_SECRET_VALUE}`);
    expect(two('sesame-1', 'sesame-2')).not.toContain('share');
    // Two long ones, kept by how they begin: what is compared is the secret, and not the words in its place.
    const long = (secret: string) => heldArgsPreview({ password: secret.repeat(600), note: 'All of it. '.repeat(400) });
    const both = (a: string, b: string) => renderBatchItemsBlock([a, b].map((secret) => ({ summary: '', ...long(secret) })));
    expect(both('sesame-1', 'sesame-1')).toContain(`password: ${HIDDEN_SECRET_VALUE}`);
    expect(both('sesame-1', 'sesame-1').split(HIDDEN_SECRET_VALUE)).toHaveLength(2);
    expect(both('sesame-1', 'sesame-2').split(HIDDEN_SECRET_VALUE)).toHaveLength(3);
  });

  it('⛔ nor says once for both what is a secret in one call alone, whichever comes first', () => {
    for (const names of [['NODE_ENV', 'STRIPE_SECRET_KEY'], ['STRIPE_SECRET_KEY', 'NODE_ENV']]) for (const length of [1, 600]) {
      const items = names.map((key) => ({ summary: '', ...heldArgsPreview({ key, value: 'same-in-both '.repeat(length) }) }));
      for (const text of [renderBatchItemsBlock(items), batchItemsPlainLister(items)(4_096)]) {
        expect(text.split(HIDDEN_SECRET_VALUE)).toHaveLength(2);
        // The line of the ordinary one shows it, and the line of the secret does not.
        const line = (name: string) => text.split('\n').find((one) => one.includes(name))!;
        expect(line('NODE_ENV')).toContain('same-in-both');
        expect(line('STRIPE_SECRET_KEY')).not.toContain('same-in-both');
      }
    }
  });

  it('nor in the line of a call that could not be kept, nor in how a long one begins', () => {
    none(items.map((item) => item.summary).join());
    const long = heldArgsPreview({ ...call('1'), letter: 'Dear Mia. '.repeat(600), private_key: 'made-up-'.repeat(60) });
    expect(long.args_preview).toBeUndefined();
    const brief = long.args_brief!;
    none(brief.map(({ begins }) => begins ?? '').join());
    none(renderBatchItemsBlock([{ summary: '', args_brief: brief }, items[1]!]) + batchItemsPlainLister([{ summary: '', args_brief: brief }, items[1]!])(4_096));
    // One that an earlier version kept, with its beginning in it.
    const old = [{ path: ['private_key'], begins: 'made-up-key', hides: 'made-up-hidden', whole: 'x' }, { path: ['title'], value: 'Till 1' }];
    none(renderBatchItemsBlock([{ summary: '', args_brief: old }]) + summarizeArgsPreview(undefined, old));
  });

  it('⛔ a long list or group beside a value is one, and no name or text of it: a call kept short hides what the whole one does', () => {
    const long = ['All of it. '.repeat(500)], made = 'recued-core.x.secret.create';
    for (const [args, action] of [[{ content: long, data: { parts: { text: 'sesame-1' } } }, made], [{ key: 'Door code', body: { title: long, values: { text: 'sesame-1' } } }, undefined],
      [{ key: 'Door code', body: { data: { title: { long }, value: 'sesame-1' } } }, undefined]] as const) {
      const kept = heldArgsPreview(args, undefined, action), text = summarizeArgsPreview(kept.args_preview, kept.args_brief, undefined, action);
      expect(kept.args_preview).toBeUndefined();
      expect(text).toContain(HIDDEN_SECRET_VALUE);
      expect(text).toContain('All of');
      expect(text).not.toContain('sesame');
    }
  });

  it('⛔ nor says a long value once for two calls, where a part of it is a secret in one of them', () => {
    const data = { a: { b: { content: 'open-1', more: 'All of it. '.repeat(500) } } };
    const listed = (...types: string[]) => { const items = types.map((type) => ({ summary: '', ...heldArgsPreview({ type, data }) })); return [renderBatchItemsBlock(items), batchItemsPlainLister(items)(4_096)].map((text) => text.split('\n')); };
    for (const lines of listed('plain_text', 'secret_text')) {
      expect(lines.filter((line) => line.includes('open-1'))).toEqual([expect.stringMatching(/^ *1\. .*plain_text/)]);
      expect(lines.filter((line) => line.includes(HIDDEN_SECRET_VALUE))).toEqual([expect.stringMatching(/^ *2\. .*secret_text/)]);
    }
    // Shown alike in both, it is said once.
    for (const type of ['plain_text', 'secret_text']) for (const lines of listed(type, type)) expect(lines.filter((line) => line.includes('All of'))).toHaveLength(1);
  });

  it('hides by the name beside a value, and by what the action makes, however a call is kept', () => {
    // Too long to be kept whole: its long values by how they begin. The key is short and the certificate it goes with is not.
    const action = 'recued-core.x.secret.create', words = 'For the shop. '.repeat(500);
    const pair = (n: string, note = '') => ({ body: { key: 'DOOR_PASSWORD', value: `sesame-${n}` }, note: `${note}Note ${n}` });
    const made = (n: string, note = '') => ({ name: `ledger ${n}`, payload: `sesame-${n}`.repeat(40), content: `sesame-${n}`, note: `${note}Note ${n}` });
    const certified = (n: string, note = '') => ({ cert: `open ${words}`, key: `sesame-${n}`, note: `${note}Note ${n}` });
    for (const [make, id] of [[pair, undefined], [made, action], [certified, undefined]] as const) for (const note of ['', words]) {
      const items = ['1', '2'].map((n) => { const kept = heldArgsPreview(make(n, note), undefined, id); return { ...kept, summary: summarizeArgsPreview(kept.args_preview, kept.args_brief, undefined, id), ...(id ? { action: id } : {}) }; });
      if (note) expect(items[0]!.args_preview).toBeUndefined();
      for (const text of [renderBatchItemsBlock(items), batchItemsPlainLister(items)(4_096), ...items.map(({ summary }) => summary)]) {
        expect(text).not.toContain('sesame');
        expect(text).toContain(HIDDEN_SECRET_VALUE);
      }
      if (!note) for (const n of ['Note 1', 'Note 2']) expect(renderBatchItemsBlock(items)).toContain(n);
    }
    // In a field that every object has.
    const odd = heldArgsPreview(JSON.parse(`{"__proto__":{"key":"DOOR_PASSWORD","value":"sesame-1"},"note":"${words}"}`) as Record<string, unknown>);
    expect(odd.args_brief?.map(({ path }) => path.join('.'))).toEqual(['__proto__.key', '__proto__.value', 'note']);
    expect(renderBatchItemsBlock([{ summary: '', ...odd }])).toMatch(/^(?![^]*sesame)[^]*DOOR_PASSWORD[^]*Hidden/u);
    // Only for the action that makes one.
    expect(renderBatchItemsBlock([{ summary: '', args_preview: { payload: 'open 9 to 5' } }])).toContain('open 9 to 5');
  });

  it('a name the owner knows never brings a secret back', () => {
    const labels = { password: { 'sesame-1': 'sesame-1 (yours)' }, '*': { 'key-1': 'key-1 (Mia)' } };
    none(renderBatchItemsBlock([{ summary: '', args_preview: { password: 'sesame-1', value: { api_key: 'key-1' }, list: [{ token: 'key-1' }] } }], labels));
    // Nor the name of one text in a list, for the one beside it that holds a secret; nor a body written in HTML.
    const said = renderBatchItemsBlock([{ summary: '', args_preview: { people: ['mia@example.org', '{"city":"Rome","password":"sesame-1"}'], body_format: 'html', body: '{"password":"sesame-2","text":"<p>Hello <b>Mia</b></p>"}' } }],
      { people: { 'mia@example.org': 'Mia' } });
    none(said);
    for (const words of ['Mia', 'Rome', 'Hello']) expect(said).toContain(words);
  });
});

/** The owner, 2026-12-28: "it is actually a must because we cannot hide anything for user unless we are permitted to". */
describe('what the owner asked to see', () => {
  const args = { password: 'sesame-1', address: 'postgres://mia:sesame-2@db.example.org/shop', city: 'Rome' };
  const rows = (show = withoutSecretsOf(args)): unknown[] => Object.entries(args).map(([name, value]) => show(name, value));
  const covered = [HIDDEN_SECRET_VALUE, 'postgres://mia:•••@db.example.org/shop', 'Rome'];

  it('is there while it is read, and covered again right after', () => {
    expect(rows()).toEqual(covered);
    expect(withHiddenValuesShown(rows)).toEqual(Object.values(args));
    expect(rows()).toEqual(covered);
  });

  it('⛔ is covered again after a reading that fails, and whatever a reading leaves for later is covered', async () => {
    expect(() => withHiddenValuesShown(() => { throw new Error('unreadable'); })).toThrow('unreadable');
    expect(rows()).toEqual(covered);
    expect(rows(withHiddenValuesShown(() => withoutSecretsOf(args)))).toEqual(covered);
    expect(await withHiddenValuesShown(async () => { await null; return rows(); })).toEqual(covered);
  });

  it('a row says whether it covers something, and so does an approval that has rows', () => {
    expect(covered.map(hidesAValue)).toEqual([true, true, false]);
    const [hidden, plain] = [HIDDEN_SECRET_VALUE, 'Rome'].map((value) => [{ value }]);
    // The question about a sign-in code covers it in its text and has no rows: its card has the code itself.
    const text = 'The email says: “Your code is •••”';
    expect([{ text, details: plain }, { text: 'Add it?', details: hidden }, { text: 'Add it?', details: plain }, { text, details: [] }, { text }]
      .map((ask) => approvalHides(ask))).toEqual([true, true, false, false, false]);
  });
});

// D-443 (2026-12-31, the owner: "yes to all") — 217 actions give back a password or a key, and it stayed in what Recued keeps.
describe('what Recued keeps of a call', () => {
  it('has the new key hidden and all else as it came: its id, what an undo needs', () => {
    expect(answerWithoutSecrets({ result: { id: 'key_7', name: 'Shop', token: 'made-up-1', scopes: ['read'] } }, 'recued-core.shop.api_key.create'))
      .toEqual({ result: { id: 'key_7', name: 'Shop', token: HIDDEN_SECRET_VALUE, scopes: ['read'] } });
    expect(answerWithoutSecrets({ data: [{ id: 'we_1', signing_secret: 'made-up-2', url: 'https://example.org/in' }] }))
      .toEqual({ data: [{ id: 'we_1', signing_secret: HIDDEN_SECRET_VALUE, url: 'https://example.org/in' }] });
  });

  it('by what the action makes, where the name beside it says nothing', () => {
    const answer = { name: 'STRIPE', value: 'made-up-3' };
    expect(answerWithoutSecrets(answer, 'recued-core.shop.secret.create')).toEqual({ name: 'STRIPE', value: HIDDEN_SECRET_VALUE });
    // ⛔ Never all of it: an undo reads the new record's id.
    expect(answerWithoutSecrets({ result: { data: { id: 'sec_1', secret: 'made-up' } } }, 'recued-core.shop.secret.create')).toEqual({ result: { data: { id: 'sec_1', secret: HIDDEN_SECRET_VALUE } } });
    expect(answerWithoutSecrets(answer, 'recued-core.shop.label.create')).toBe(answer);
  });

  it('⛔ is the very same where there is nothing to hide, so nothing is written anew', () => {
    const answer = { data: [{ id: 1, tokens_used: 812, secret_name: 'Shop key' }] }, args = { method: 'POST', 'body.name': 'Shop' };
    expect(answerWithoutSecrets(answer)).toBe(answer);
    expect(callWithoutSecrets(args)).toBe(args);
    expect(answerWithoutSecrets(undefined)).toBeUndefined();
    // Nor are bytes read one by one: 3 MB of them took two seconds.
    const bytes = Object.assign(new Uint8Array(9), { token: 'made-up' });
    expect((answerWithoutSecrets({ file: bytes }) as { file: unknown }).file).toBe(bytes);
  });

  it('of what was sent, the address and the account stay: an undo finds its action by them', () => {
    const sent = { connection_kind: 'api', connection: 'Shop', method: 'PUT', path: '/v1/users/7', 'body.password': 'made-up-4',
      'body.env': [{ key: 'STRIPE_SECRET_KEY', value: 'made-up-5' }] };
    expect(callWithoutSecrets(sent, 'recued-core.shop.user.update')).toEqual({ ...sent, 'body.password': HIDDEN_SECRET_VALUE,
      'body.env': [{ key: 'STRIPE_SECRET_KEY', value: HIDDEN_SECRET_VALUE }] });
  });

  it('⛔ and the note itself is no value to send: an AI copies what stands in an old answer', () => {
    for (const value of [HIDDEN_SECRET_VALUE, { 'body.value': HIDDEN_SECRET_VALUE }, { headers: { Authorization: `Bearer ${HIDDEN_SECRET_VALUE}` } },
      { list: [{ a: 1 }, { b: [HIDDEN_SECRET_VALUE] }] }]) expect(holdsHiddenNote(value)).toBe(true);
    const loop: Record<string, unknown> = { name: 'Shop' }; loop.self = [loop, loop];
    for (const value of [undefined, null, 7, 'Shop', loop, new Uint8Array(9), {},
      `Hello Ana, where the page says "${HIDDEN_SECRET_VALUE}", press "Show hidden values" and copy what is there into the field. ${'It takes a minute. '.repeat(9)}`,
    ]) expect(holdsHiddenNote(value)).toBe(false);
  });
});
