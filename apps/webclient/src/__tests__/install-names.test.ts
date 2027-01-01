import { describe, expect, it } from 'vitest';

import { actionName, grantNamer, operationInWords, operationNamed, packTopics, permissionsInWords, recipeNamer, slugInWords, tagInWords } from '../settings/install-names.js';

const preview = {
  will_enable: [{ recipe_id: 'mail-meeting-minutes', name: 'Mail the minutes and who does what' }],
  recipe_names: [
    { slug: 'mail-meeting-minutes', name: 'Mail the minutes and who does what' },
    { slug: 'constructor', name: 'Build a site plan' },
  ],
};

describe('what the install page calls what a pack brings', () => {
  it('a recipe is its name, and its slug in words until the server has said it', () => {
    expect(recipeNamer(preview)('mail-meeting-minutes')).toBe('Mail the minutes and who does what');
    expect(recipeNamer(preview)('constructor')).toBe('Build a site plan');
    expect(recipeNamer(undefined)('mail-meeting-minutes')).toBe('Mail meeting minutes');
    expect(recipeNamer(undefined)('constructor')).toBe('Constructor');
    expect(slugInWords('weekly_client-report')).toBe('Weekly client report');
  });

  it('an action is what it does, whatever its id carries in front', () => {
    expect(operationInWords('deal.update')).toBe('Update deal');
    expect(operationInWords('acme/crm.deal.update')).toBe('Update deal');
    expect(operationInWords('acme.deal.update')).toBe('Update deal');
  });

  it('⛔ an action whose name holds no sure verb keeps the order of its words, rather than a wrong guess', () => {
    expect(operationInWords('indices.indices_stats_1')).toBe('Indices stats');
    expect(operationNamed('acme/crm.indices.stats')).toBe('Indices stats (acme/crm.indices.stats)');
  });

  // Two ids can read the same, and an owner's rule stays with the id.
  it('names an action and its id where the id decides something', () => {
    expect(operationNamed('acme.deal.archive')).toBe('Archive deal (acme.deal.archive)');
  });

  // In a list with the id under the name nothing is guessed: a key with no known verb keeps the order of its words.
  it.each([
    ['deal.update', 'Update deal'],
    ['webhooks.delete_webhook', 'Delete webhook'],
    ['account.contact.remove', 'Remove account contact'],
    ['get_status_page_service', 'Get status page service'],
    ['opencode.status', 'Opencode status'],
    ['certificates.activate_project_certificates', 'Activate project certificates'],
    ['indices.indices_stats_1', 'Indices stats'],
    ['transcribe', 'Transcribe'],
    ['', ''],
  ])('an action of a list, %s, is “%s”', (key, words) => {
    expect(actionName(key)).toBe(words);
  });

  it('says what a pack is about: its tags in words, without the ones for programs', () => {
    expect(packTopics(['pack:wise', 'wise', 'business', 'account-details', 'api', 'composition', 'v3', 'Wise'],
      'Business Balances - Wise. Read balances and account details.')).toEqual(['Wise', 'Business', 'Account details']);
    expect(tagInWords('github', 'Issues - GitHub')).toBe('GitHub');
    expect(tagInWords('crm')).toBe('CRM');
    // Part of another word is no match, and a tag with a sign of a pattern is text.
    expect(tagInWords('rent', 'Current rental')).toBe('Rent');
    expect(tagInWords('c++', 'Lint C++ files')).toBe('C++');
    expect(packTopics(['composition', 'v1'], 'x')).toEqual([]);
    expect(packTopics(['d-165', 'D-207', 'd1'], 'Cloudflare D1')).toEqual(['D1']);
  });

  it('what a level adds: a recipe by its name, an action in words', () => {
    const name = grantNamer(preview);
    expect(['recued-core/mail-meeting-minutes', 'invoice.send', 'webhooks.delete_webhook'].map(name))
      .toEqual(['Mail the minutes and who does what', 'Send invoice', 'Delete webhook']);
  });

  it('permissions are listed in words, without the one every install has', () => {
    expect(permissionsInWords(['install_bulk_pack', 'mail_send', 'read_memory'])).toEqual(['Send email', 'Read your memory']);
    expect(permissionsInWords(['install_bulk_pack'])).toEqual([]);
  });
});
