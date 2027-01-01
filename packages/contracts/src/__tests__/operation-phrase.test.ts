/** D-261 follow-on: an action's id already holds the words, and the owner always gets them. The keys are made up in the forms the
 *  shipped packs use. */
import { describe, expect, it } from 'vitest';
import { describeCatalogOperation, namesVerbAndThing, packActionName } from '../operation-phrase.js';

const phrase = (operation_key: string, catalog_slug?: string): string =>
  describeCatalogOperation({ operation_key, ...(catalog_slug !== undefined ? { catalog_slug } : {}) });

describe('describeCatalogOperation', () => {
  it('composes verb + vendor + entity from the identifier alone', () => {
    expect(phrase('opportunity.delete', 'salesforce-catalog')).toBe('Delete opportunity · Salesforce');
    expect(phrase('deal.create', 'hubspot-catalog')).toBe('Create deal · HubSpot');
    expect(phrase('invoice.send')).toBe('Send invoice');
  });

  /** Capitalising the first letter wrote "Hubspot" into owner approvals. */
  it('writes a brand or an abbreviation the way its pack does', () => {
    expect(phrase('invoice.create', 'quickbooks-accounting')).toBe('Create invoice · QuickBooks Accounting');
    expect(phrase('issue.create', 'github-rest-repositories-1')).toBe('Create issue · GitHub REST Repositories 1');
    expect(phrase('order.create', 'paypal-checkout-orders')).toBe('Create order · PayPal Checkout Orders');
    expect(phrase('agreement.send', 'adobe-sign-agreement-workflows')).toBe('Send agreement · Adobe Sign Agreement Workflows');
    expect(phrase('sdk_keys.create_api_url')).toBe('Create API URL (SDK keys)');
    expect(phrase('issue.create', 'github-pack')).toBe('Create issue · GitHub');
  });

  /** ⛔ The list is a plain object: a slug word that names one of its inherited
   *  members must read as itself, not as that member. */
  it('reads a slug word that names an object member as a word', () => {
    expect(phrase('record.create', 'constructor-catalog')).toBe('Create record · Constructor');
    expect(phrase('constructor.toString')).toBe('Constructor toString');
  });

  // Owner, 2026-12-29: "turn them into plain words". "Void" stays: "that is meaningful in payment processing".
  it.each([
    ['invoice.void', 'Void invoice'],
    ['post_credit_notes_id_void', 'Void credit note'],
    ['users.destroy_user', 'Delete user'],
    ['kill_session', 'Terminate session'],
    ['cache.purge', 'Clear cache'],
    ['deploy.rollback', 'Roll back deploy'],
    ['contact.upsert', 'Add or update contact'],
    ['patch_team', 'Update team'],
    ['put_routes', 'Save routes'],
    ['process.execute_command', 'Run command (process)'],
    // ⛔ At one vendor it brings a record back from the bin: not "Get".
    ['retrieve_recycled_injury', 'Retrieve recycled injury'],
  ])('says %s in a word everybody knows: “%s”', (key, words) => { expect(phrase(key)).toBe(words); });

  it.each([
    // In front, in one part or in several.
    ['resources.get_all_properties_for_a_resource', 'Get all properties for a resource'],
    ['delete_approval_request_for_flag', 'Delete approval request for flag'],
    ['order.note.update', 'Update order note'],
    // At the end.
    ['account_authentication_method_delete', 'Delete account authentication method'],
    ['invoice_pay', 'Pay invoice'],
    ['email_templates_create', 'Create email templates'],
    // Inside.
    ['application_remove_hiring_team_member', 'Remove hiring team member (application)'],
    ['user_create_interviewer_pause', 'Create interviewer pause (user)'],
    ['permanently_delete_a_contact', 'Delete a contact (permanently)'],
    // As a sentence.
    ['shipments.creates_or_updates_a_new_shipment', 'Create or update a new shipment'],
    ['tasks.bulk_delete_tasks', 'Delete tasks in bulk'],
    ['batch.accounts_destroy_all', 'Delete all accounts in bulk'],
    ['pdf.to_text', 'Convert PDF to text'],
    ['document.office_to_html', 'Convert office to HTML (document)'],
  ])('finds the verb of %s: “%s”', (key, words) => { expect(phrase(key)).toBe(words); });

  /** ⛔ "Version build" or "List copy from …" would be worse than the id: a word that is not sure to be a verb stays in its place. */
  it.each([
    ['cluster.indices', 'Cluster indices'],
    ['build.version', 'Build version'],
    ['ledger.balance_report', 'Ledger balance report'],
    ['copy_from_standard_cost_code_list', 'Copy from standard cost code list'],
    ['check_can_delete_monitor', 'Check can delete monitor'],
    ['record_engine_event_destroy', 'Record engine event destroy'],
    ['send_status_update', 'Send status update'],
    ['lsp.did_open', 'Lsp did open'],
    ['a.b.c', 'A b c'],
  ])('⛔ guesses nothing in %s: “%s”', (key, words) => { expect(phrase(key)).toBe(words); });

  // Names made from web addresses.
  it.each([
    // How the request is sent says little: to a group, to the one in it, or with what it does behind.
    ['post_refunds', 'Submit refunds'],
    ['post_refunds_refund', 'Submit refund'],
    ['post_charges_charge_refund', 'Refund charge'],
    ['post_charges_charge_refunds_refund', 'Submit charge refund'],
    ['post_campaigns_id_actions_send', 'Send campaign'],
    ['post_campaigns_id_actions_cancel_send', 'Cancel send (campaign)'],
    ['put_archive_gate', 'Archive gate'],
    ['patch_trigger_workflow', 'Update trigger workflow'],
    ['post_employees_employeeid_start_date', 'Submit employee start date'],
    // By itself it publishes.
    ['message.post', 'Post message'],
    // The group and the one in it are said once.
    ['put_v1_companies_company_id_payrolls', 'Save company payrolls'],
    ['delete_groups_by_id', 'Delete group'],
    ['patch_people_id', 'Update person'],
    ['delete_load_balancers_loadbalancerid', 'Delete load balancer'],
    // The group twice is not the one in it.
    ['post_ai_agents_v1_agents', 'Submit AI agents'],
    ['put_people_id_work_entry_id', 'Save person work entry'],
    // Nor is an address by a name anything that is done.
    ['put_sdk_apps_by_sdk_app_name_by_sdk_app_version_modules_by_sdk_module_name_api', 'Save SDK app module API'],
    ['delete_sdk_apps_by_sdk_app_name_by_sdk_app_version', 'Delete SDK app'],
    ['reminder.by_reminder.update', 'Update reminder'],
    ['post_apps_by_app_visibility', 'Submit app visibility'],
    ['delete_group_by_name', 'Delete group by name'],
    ['get_task_by_task_list_template_id', 'Get task'],
    // ⛔ But an id that is itself what changes stays, also behind a method where a verb says that it is no address.
    ['update_user_id', 'Update user ID'],
    ['dns_id.update', 'Update DNS ID'],
    ['post_create_unit_id_type', 'Create unit ID type'],
  ])('reads the address in %s: “%s”', (key, words) => { expect(phrase(key)).toBe(words); });

  /** ⛔ Elsewhere three in four of these made something new, or did something else. */
  it('calls a "post" to the one in a group an update only at the two vendors where it always is one', () => {
    expect(phrase('post_refunds_refund', 'stripe-billing')).toBe('Update refund · Stripe Billing');
    expect(phrase('templates.post_templates_templateid_team', 'northflank-templates')).toBe('Update template · Northflank Templates');
    expect(phrase('post_agents_by_agent_id', 'acme-agents')).toBe('Submit agent · Acme Agents');
  });

  // 2026-12-29: seven readers held 4,400 names against what the packs say. Each of these stood for a group of misleading ones.
  it.each([
    ['reactions.delete_for_issue_comment', 'Delete reactions for issue comment'], // was "Delete for issue comment (reactions)"
    ['tasks.add_to_project', 'Add tasks to project'],
    ['space.invite_to_space', 'Invite to space'],
    ['members.subscribe_to_column', 'Subscribe to column (members)'], // ⛔ never "Subscribe members to column"
    ['post_payment_records_id_report_refund', 'Report refund (payment record)'], // it refunds nothing
    ['candidate_upload_resume', 'Upload resume (candidate)'], // it continues nothing
    ['kafka.kafka_connect_delete_connector', 'Delete connector (kafka connect)'], // was "Connect delete connector"
    ['search.index_close', 'Close search index'],
    ['post_approval_request_apply_for_flag', 'Apply approval request for flag'], // "Apply for" asks for one
    ['exports_create_lead', 'Create export (lead)'], // it makes no lead
    ['put_launch_gate', 'Launch gate'], // was "Save launch gate"
    ['put_abandon_experiment', 'Abandon experiment'],
    ['route_post_alert_rule', 'Submit alert rule'],
    ['route_put_mute_timing', 'Save mute timing'], // a thing, and nothing is muted
    ['connector.connector_sync_job_claim', 'Connector sync job claim'], // it syncs nothing
    ['untagged.admin_keys_delete', 'Delete admin keys'], // not only those without a tag
    ['nodes_clear_repositories_metering_archive', 'Clear repositories metering archive (nodes)'], // it archives nothing
    ['post_credit_grants_id_expire', 'Expire credit grant'],
    ['deleteprojectspendlimit', 'Delete projectspendlimit'],
    ['put_fully_roll_out_trigger', 'Fully roll out trigger'], // was "Save fully roll out trigger"
    ['patch_partially_update_gates', 'Partially update gates'],
    ['request_delete', 'Request delete'], // was "Delete request", of an account
    ['requests.request_delete', 'Delete requests'],
    ['bulk_actions_delete_create', 'Delete in bulk'],
    ['bulk_actions_subscriptions_create', 'Create bulk actions subscriptions'],
  ])('does not mislead about %s: “%s”', (key, words) => { expect(phrase(key)).toBe(words); });

  it('says a thing once, and says what else the action is about', () => {
    expect(phrase('webhooks.delete_webhook', 'stripe-catalog')).toBe('Delete webhook · Stripe');
    expect(phrase('policies.update_policy')).toBe('Update policy');
    expect(phrase('service_mail.service_mail_topic_delete')).toBe('Delete service mail topic');
    expect(phrase('materialorders.update_a_material_order_line')).toBe('Update a material order line');
    expect(phrase('contact.add_tag')).toBe('Add tag (contact)');
    expect(phrase('tickets.delete_many')).toBe('Delete many tickets');
    expect(phrase('acme_api.update_order', 'acme-shop')).toBe('Update order · Acme Shop');
  });

  /** ⛔ "Remove user" for an item of the user, only because the pack is called "Acme Items". */
  it('⛔ never drops a word of the thing itself for being in the name of the app', () => {
    expect(phrase('acme_api.user_items_remove', 'acme-items')).toBe('Remove user items · Acme Items');
    expect(phrase('acme_api.post_climate_orders_order_cancel', 'acme-climate')).toBe('Cancel climate order · Acme Climate');
  });

  it('leaves out a catalog that has a code for a name', () => {
    expect(phrase('account.update', `records-${'0123456789abcdef'.repeat(2)}`)).toBe('Update account');
    expect(phrase('create_issue_1a2b3c4d', `mcp-${'0123456789abcdef'.repeat(2)}`)).toBe('Create issue');
    expect(phrase('create_issue_1a2b3c4d', 'mcp-toolbox')).toBe('Create issue 1a2b3c4d · MCP Toolbox');
  });

  it.each(['', '.', '1', 'v2', '_', 'a..b', 'x_', 'id', 'by_id', 'post', 'post_id', 'post_v1', 'bulk', 'bulk_delete', 'to', 'actions', 'UPPER_case', 'a-b.c-d'])(
    'has words for any key, also “%s”', key => {
      expect(phrase(key)).toMatch(/^[^_./]*$/u);
      expect(phrase(key) === '').toBe(!/[a-z0-9]/iu.test(key));
    });
});

it('knows whether a name holds a sure verb and what it is done to', () => {
  expect(['tag.prune', 'orders.order_delete', 'post_refunds'].filter(key => !namesVerbAndThing(key))).toEqual([]);
  expect(['cluster.indices', 'ledger.balance_report', 'a.b.c', 'prune', ''].filter(namesVerbAndThing)).toEqual([]);
});

it('reads both forms of a whole id, and nothing else', () => {
  expect(packActionName('acme/quickbooks-accounting.invoice.void')).toBe('Void invoice · QuickBooks Accounting');
  expect(packActionName('acme.quickbooks-accounting.invoice.void')).toBe('Void invoice · QuickBooks Accounting');
  expect(['core.mail.send', 'mail-send', 'invoice.void', 'a sentence. With two. Stops', '', '/x.y'].filter(id => packActionName(id) !== undefined)).toEqual([]);
});
