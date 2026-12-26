/** D-418 R2 — the services whose MCP server Recued recognizes in an AI app's settings, and its own pack for each.
 *
 *  Addresses, program names and key settings are the services' own, read from their documentation or package on
 *  2026-12-22. `keys` lists only the settings whose value the PACK can connect with: a key that works on the MCP
 *  server alone (Notion's MCP token, Stripe's agent key, Atlassian's email-and-token pair) is left out, so the scan
 *  asks for one instead of promising a connection that fails.
 *
 *  ⚠ The packs live in the marketplace, which a scan on the owner's computer never contacts, so their titles are
 *  written here. `d-192-pack-owned-first-party-sources.test.ts` holds them to `community/packs`. */

export interface KnownServicePack {
  readonly slug: string;
  /** The title the marketplace shows, which is what the owner searches for. */
  readonly title: string;
}

export interface KnownService {
  readonly name: string;
  readonly packs: readonly KnownServicePack[];
  /** What the pack connects with: a key the owner gives, or the service's own sign-in. */
  readonly connects_with: 'key' | 'sign_in';
  /** A setting that points outside these is a self-hosted copy, which the pack does not reach. */
  readonly domains: readonly string[];
  /** Its hosted MCP server's host, with the port when it is not the usual one. */
  readonly hosts: readonly string[];
  /** Its local MCP server's package, image or program. */
  readonly programs: readonly string[];
  /** An environment variable, a `--option`, an address parameter or a header; `PROGRAM_ARGUMENT` for a bare one. */
  readonly keys: readonly string[];
}

/** The name a key gets when it is a program's argument with no name of its own. */
export const PROGRAM_ARGUMENT = 'its arguments';

const AUTHORIZATION = 'Authorization';

const pack = (slug: string, title: string): readonly KnownServicePack[] => [{ slug, title }];

export const KNOWN_SERVICES: readonly KnownService[] = [
  {
    name: 'GitHub', packs: pack('github-pack', 'GitHub Pack'), connects_with: 'key',
    domains: ['github.com', 'githubcopilot.com'], hosts: ['api.githubcopilot.com'],
    programs: ['ghcr.io/github/github-mcp-server', 'github-mcp-server', '@modelcontextprotocol/server-github', 'mcp/github'],
    keys: ['GITHUB_PERSONAL_ACCESS_TOKEN', AUTHORIZATION],
  },
  {
    name: 'GitLab', packs: pack('gitlab', 'Code Projects - GitLab'), connects_with: 'key',
    domains: ['gitlab.com'], hosts: ['gitlab.com'],
    programs: ['@modelcontextprotocol/server-gitlab', 'mcp/gitlab'],
    keys: ['GITLAB_PERSONAL_ACCESS_TOKEN'],
  },
  {
    name: 'Linear', packs: pack('linear', 'Work Tracking - Linear'), connects_with: 'key',
    domains: ['linear.app'], hosts: ['mcp.linear.app'], programs: [], keys: [AUTHORIZATION],
  },
  {
    name: 'Notion', packs: pack('notion', 'Workspace - Notion'), connects_with: 'key',
    domains: ['notion.com', 'notion.so'], hosts: ['mcp.notion.com'], programs: ['@notionhq/notion-mcp-server'],
    keys: ['NOTION_TOKEN'],
  },
  {
    name: 'Sentry', packs: pack('sentry', 'Full Sentry API'), connects_with: 'key',
    domains: ['sentry.io', 'sentry.dev'], hosts: ['mcp.sentry.dev'], programs: ['@sentry/mcp-server', 'sentry'],
    keys: ['SENTRY_AUTH_TOKEN', 'SENTRY_ACCESS_TOKEN', '--access-token', AUTHORIZATION],
  },
  {
    name: 'Slack', packs: pack('slack', 'Team Chat - Slack'), connects_with: 'key',
    domains: ['slack.com'], hosts: ['mcp.slack.com'],
    programs: ['@modelcontextprotocol/server-slack', 'mcp/slack', '@zencoderai/slack-mcp-server', 'zencoderai/slack-mcp'],
    keys: ['SLACK_BOT_TOKEN'],
  },
  {
    name: 'Stripe', packs: pack('stripe', 'Full Stripe API'), connects_with: 'key',
    domains: ['stripe.com'], hosts: ['mcp.stripe.com'], programs: ['@stripe/mcp'],
    keys: ['STRIPE_SECRET_KEY', '--api-key'],
  },
  {
    name: 'Supabase', packs: pack('supabase', 'Backend Platform - Supabase'), connects_with: 'key',
    domains: ['supabase.com', 'supabase.co'], hosts: ['mcp.supabase.com'], programs: ['@supabase/mcp-server-supabase'],
    keys: ['SUPABASE_ACCESS_TOKEN', '--access-token', AUTHORIZATION],
  },
  {
    name: 'Exa', packs: pack('exa', 'Web Search — Exa'), connects_with: 'key',
    domains: ['exa.ai'], hosts: ['mcp.exa.ai'], programs: ['exa-mcp-server'],
    keys: ['EXA_API_KEY', 'exaApiKey', 'x-api-key', AUTHORIZATION],
  },
  {
    name: 'Figma', packs: pack('figma', 'Design Collaboration - Figma'), connects_with: 'key',
    // The Figma app on the owner's computer answers on this port itself.
    domains: ['figma.com'], hosts: ['mcp.figma.com', '127.0.0.1:3845', 'localhost:3845'], programs: ['figma-developer-mcp'],
    keys: ['FIGMA_API_KEY', '--figma-api-key'],
  },
  {
    name: 'Jira and Confluence', connects_with: 'key',
    packs: [
      { slug: 'jira', title: 'Work Tracking - Jira' },
      { slug: 'confluence', title: 'Knowledge Base - Confluence' },
    ],
    domains: ['atlassian.com', 'atlassian.net'], hosts: ['mcp.atlassian.com'], programs: ['mcp-atlassian'], keys: [],
  },
  {
    name: 'Cloudflare', packs: pack('cloudflare', 'Infrastructure Inventory - Cloudflare'), connects_with: 'key',
    domains: ['cloudflare.com'], hosts: ['mcp.cloudflare.com'], programs: [], keys: [AUTHORIZATION],
  },
  {
    name: 'Vercel', packs: pack('vercel', 'Full Vercel REST API'), connects_with: 'key',
    domains: ['vercel.com'], hosts: ['mcp.vercel.com'], programs: [], keys: [],
  },
  {
    name: 'Neon', packs: pack('neon', 'Neon Pack'), connects_with: 'key',
    domains: ['neon.tech', 'neon.com'], hosts: ['mcp.neon.tech'], programs: ['@neondatabase/mcp-server-neon'],
    keys: ['NEON_API_KEY', PROGRAM_ARGUMENT, AUTHORIZATION],
  },
  {
    name: 'Airtable', packs: pack('airtable', 'Records - Airtable'), connects_with: 'key',
    domains: ['airtable.com'], hosts: ['mcp.airtable.com'], programs: ['airtable-mcp-server'], keys: ['AIRTABLE_API_KEY'],
  },
  {
    name: 'Asana', packs: pack('asana', 'Full Asana REST API'), connects_with: 'key',
    domains: ['asana.com'], hosts: ['mcp.asana.com'], programs: ['@roychri/mcp-server-asana'], keys: ['ASANA_ACCESS_TOKEN'],
  },
  {
    name: 'Google Drive', packs: pack('gdrive', 'Google Drive Storage'), connects_with: 'sign_in',
    domains: ['google.com', 'googleapis.com'], hosts: [], programs: ['@modelcontextprotocol/server-gdrive', 'mcp/gdrive'],
    keys: [],
  },
  {
    name: 'HubSpot', packs: pack('hubspot', 'HubSpot'), connects_with: 'sign_in',
    domains: ['hubspot.com', 'hubapi.com'], hosts: ['mcp.hubspot.com'], programs: ['@hubspot/mcp-server'], keys: [],
  },
  {
    name: 'Brave Search', packs: pack('brave-search', 'Search Intelligence - Brave Search'), connects_with: 'key',
    domains: ['brave.com'], hosts: [],
    programs: ['@brave/brave-search-mcp-server', '@modelcontextprotocol/server-brave-search', 'mcp/brave-search'],
    keys: ['BRAVE_API_KEY', '--brave-api-key'],
  },
  {
    name: 'Tavily', packs: pack('tavily', 'Tavily — Search, Extract, Crawl & Research'), connects_with: 'key',
    domains: ['tavily.com'], hosts: ['mcp.tavily.com'], programs: ['tavily-mcp'],
    keys: ['TAVILY_API_KEY', 'tavilyApiKey', AUTHORIZATION],
  },
  {
    name: 'Firecrawl', packs: pack('firecrawl', 'Web Data - Firecrawl'), connects_with: 'key',
    domains: ['firecrawl.dev'], hosts: ['mcp.firecrawl.dev'],
    programs: ['firecrawl-mcp', 'ghcr.io/firecrawl/firecrawl-mcp-server'], keys: ['FIRECRAWL_API_KEY', AUTHORIZATION],
  },
  {
    name: 'Perplexity', packs: pack('perplexity', 'Research Intelligence - Perplexity'), connects_with: 'key',
    domains: ['perplexity.ai'], hosts: ['api.perplexity.ai'], programs: ['@perplexity-ai/mcp-server'],
    keys: ['PERPLEXITY_API_KEY', AUTHORIZATION],
  },
];
