/** D-327 follow-on — what each of Recued's own switches on a contract does, in the
 *  owner's words.
 *
 *  ⛔ ONE TEXT, TWO READERS. The Contracts page shows it beside each switch, and the
 *  public docs page `recued-docs/content/reference/grant-switches.md` is generated
 *  from it, so the page and the docs cannot say different things. The generator is
 *  `scripts/grant-switch-docs.mts`; `scripts/grant-switch-docs.test.ts` fails when
 *  the committed page drifts from this file.
 *
 *  ⛔ WRITTEN, NOT DERIVED. The kernel manifests carry a `name` and a `description`,
 *  but those are written for the AI that calls the op ("Tombstone (default) or
 *  hard-delete a note", "Run a SQLite FTS5 query against `data.email.{slug}.*`"). An
 *  owner deciding whether an AI app may do something needs the plain sentence.
 *
 *  ⚠ COMPLETE BY TEST. Every `KERNEL_OP_REGISTRY` op, every Tier-1 tool and every
 *  collection a contract can switch has an entry (`grant-switch-guide.test.ts`), so
 *  a new op that ships without one goes red there instead of reaching an owner as a
 *  bare id.
 *
 *  ⚠ `needs` IS A STATEMENT ABOUT THE SERVER, AND THE SERVER PINS IT. Each AI tool
 *  checks other switches before it does anything (`chat-tool-handlers.ts`), and the
 *  page tells the owner to switch those on. A handler that starts checking a
 *  different op must change the list here: `d-327-tool-needs.test.ts` compares it
 *  with the handlers' own constants. */

import { AI_AUTOMATION_COMMENT_REPLY_TOOL, AI_AUTOMATION_REPLY_TOOL } from './ai-automation.js';
import { GOAL_EMAIL_TOOL, GOAL_LOOK_UP_TOOL, GOAL_SUGGEST_TOOL, type GoalSuggests } from './goal-work.js';
import { ANY_ARGUMENT, approvalValueLabel, humanizeAskField, type ApprovalValueLabels } from './ask-detail-label.js';
import { isAssetDate } from './assets.js';
import { calendarAlertArg, calendarAlertWords } from './calendar-alert.js';
import { CALENDAR_CREATE_REPEAT_ARGS, calendarRepeatedCall, type CalendarRepeatDates } from './calendar-create-call.js';
import { allDayEventDays } from './calendar-days.js';
import { calendarWallClockValue } from './calendar-wall-clock.js';
import type { Tier1ToolName } from './chat.js';
import { PURSUIT_HOW_OFTEN_WORDS } from './pursuit-chat.js';
import { describeCron } from './cron-presets.js';
import { COLLECTION_GRANT_PREFIX, PRIMITIVE_GRANT_PREFIX } from './grant-entry.js';
import { memoryClaimArgLine } from './memory-relations.js';
import type { WorkEntityKind } from './work-entities.js';
import { isPursuitDays, PURSUIT_CLASS_ID, pursuitDaysWords } from './yours.js';

/** What a switch lets happen, for a person deciding whether to allow it. */
export interface GrantSwitchText {
  /** A few words, shown beside the switch: "Create a task". */
  readonly title: string;
  /** One or two short sentences, for the hover text and the public docs. */
  readonly summary: string;
}

/** Another switch an AI tool checks before it does anything. */
export interface Tier1ToolNeed {
  /** The grant entry key of that switch: a kernel op id or `data.<collection>`. */
  readonly entry: string;
  /** When it is needed, when not always: "to add tasks". Absent ⇒ every call. */
  readonly when?: string;
  /** Set when the need applies to one kind of item only, and the switch's own title
   *  already names that kind ("Your tasks", "Create a task"). The page then shows
   *  the title alone, under "One switch per kind"; the docs, which show ids, keep `when`.
   *  An occasion is no work item, but a work tool takes it as a kind (D-407). */
  readonly kind?: WorkEntityKind | 'occasion';
}

/** An AI tool's text, plus what else it needs. */
export interface Tier1ToolGuide extends GrantSwitchText {
  /** The other switches this tool checks. Empty when it checks none. */
  readonly needs: readonly Tier1ToolNeed[];
  /** Anything else an owner must know, such as a limit no switch lifts. */
  readonly note?: string;
}

const t = (title: string, summary: string): GrantSwitchText => ({ title, summary });

// ────────────────────────────────────────────────────────────────
// Recued's own operations (`KERNEL_OP_REGISTRY`), by op id
// ────────────────────────────────────────────────────────────────

/** Every Recued operation, by op id. Recipes run these as steps, and several AI
 *  tools check one before they act (`TIER1_TOOL_GUIDE[...].needs`). */
export const KERNEL_OP_GUIDE: Readonly<Record<string, GrantSwitchText>> = {
  // ── AI models
  'core.ai.classify': t('Sort into a category', 'Asks your AI model which category, from a list the recipe gives, fits some text best.'),
  'core.ai.compare': t('Compare two things', 'Asks your AI model how two pieces of data differ and where they match.'),
  'core.ai.embed': t('Turn text into numbers for search', 'Asks your AI model for numbers that stand for what some text means. Search by meaning uses them.'),
  'core.ai.extract': t('Pull out fields', 'Asks your AI model to pull named fields, like a date or an amount, out of free text.'),
  'core.ai.generate': t('Draft text', 'Asks your AI model to write a draft, like an email or an agenda, from data the recipe gives.'),
  'core.ai.prompt': t('Ask your AI model anything', 'Sends the recipe’s own question to your AI model and returns the answer. It cannot search the web.'),
  'core.ai.rewrite': t('Rewrite text', 'Asks your AI model to rewrite text in another style.'),
  'core.ai.score': t('Score against a list', 'Asks your AI model to score data against a list of points.'),
  'core.ai.sentiment': t('Read the mood of text', 'Asks your AI model whether text sounds positive, neutral or negative.'),
  'core.ai.summarize': t('Summarize', 'Asks your AI model for a short summary and the key points of a long text.'),
  'core.ai.translate': t('Translate', 'Asks your AI model to put text into another language.'),
  'core.mail.hand-to-ai-automation': t('Hand a message to an AI automation', 'Gives a message to the AI automation this recipe runs. It rates the message and works it as a case under its own grid.'),

  // ── Mail
  'core.mail.get': t('Read one email', 'Reads one email from the copy of your mail on your server.'),
  'core.mail.body-read': t('Read the full text of an email', 'Reads the whole text of one email.'),
  'core.mail.thread-read': t('Read an email thread', 'Puts every email in one thread together, oldest first.'),
  'core.mail.forward-compose': t('Write a forward of an email', 'Writes a forward of one email, with the files it came with, checked against your mail account first. Nothing is sent.'),
  'core.mail.attachments-read': t('List the files of an email', 'Lists the files that came with one email and that your server keeps a copy of.'),
  'core.mail.file-compose': t('Write an email around a file', 'Writes an email that carries one stored file, and checks whether that file already went to that address. A file in a connected folder is copied into your files first. Nothing is sent.'),
  'core.mail.fact.get': t('Read one mail fact', 'Reads one thing Recued found in your mail, like a parcel or a bill, and the facts behind it.'),
  'core.mail.fact.list': t('List mail facts', 'Lists the parcels, orders and bills Recued found in your mail, newest first.'),
  'core.mail.send': t('Send an email', 'Sends an email from one of your mail accounts.'),
  'core.mail.notify-booking-visitor': t('Email the visitor of a booking', 'Tells the person behind a booking that it changed. Recued finds their address itself, so the recipe never sees it.'),
  'core.mail.document-reminder.send': t('Send a document reminder', 'Asks a client by email for the documents still missing on their request. The email has an upload link made for it, or one you gave. A new link works for seven days and stands only in that email.'),
  'core.mail.document-reminder.status': t('Check if a client needs a reminder', 'Says whether the client has a reminder of these documents whose link still works. It also says which of them have arrived. Nothing is sent.'),
  'core.mail.sent.reconcile': t('Check that an email really went', 'Asks your mail provider whether an email Recued sent really left, and records the answer.'),
  'core.mail.mark': t('Mark an email read or unread', 'Marks one email read or unread, in your mail account and on your server.'),
  'core.mail.flag': t('Flag an email', 'Stars or flags one email, or takes the flag off.'),
  'core.mail.move': t('Move an email to a folder', 'Files one email into another folder or label.'),
  'core.mail.delete': t('Delete an email', 'Deletes one email from your mail account and from your server.'),
  'core.mail.email.get': t('Read one stored email', 'Reads one email from a mailbox stored on your server, by its id.'),
  'core.mail.email.list': t('List stored emails', 'Lists emails from a mailbox, picked by sender, folder, date and more.'),
  'core.mail.email.search': t('Search stored emails', 'Searches the words in the emails stored on your server.'),
  'core.mail.draft.create': t('Save a new draft', 'Saves a new email draft on your server. Nothing is sent.'),
  'core.mail.draft.read': t('Read a saved draft', 'Reads an email draft saved on your server.'),
  'core.mail.draft.update': t('Change a saved draft', 'Changes an email draft saved on your server.'),
  'core.mail.draft.delete': t('Delete a saved draft', 'Deletes an email draft saved on your server.'),
  'core.mail.draft.save-to-mailbox': t('Put a draft in your mailbox', 'Copies a saved draft into the Drafts folder of your mail account. You can finish it in your mail app.'),

  // ── Contacts
  'core.contact.resolve': t('Find a contact', 'Finds a contact from an email, a phone number, a nickname or an account on another site.'),
  'core.contact.business-context': t('See the business links of a contact', 'Counts the deals, tasks, meetings, bookings and projects linked to one contact. It uses no AI.'),
  'core.contact.upsert': t('Add or update a contact', 'Adds a contact, or updates the one with the same email.'),
  'core.contact.engagements.read': t('See your history with a contact', 'Lets an AI read the emails, meetings and other contact you have had with one person.'),
  'core.contact.write': t('Change your contacts', "Lets an AI add a contact, or change a contact's name, phone, company, birthday or anniversary. Each change waits for your yes, unless you let it run without asking, and then counts as yours."),

  // ── Notifications and reminders
  'core.notification.send': t('Send you a notification', 'Sends a message to you on the channels you set up, like Slack, Telegram or email. It cannot reach anyone else.'),
  'core.preapproval.request': t('Ask you to approve a future run', 'Puts a planned recipe run or a saved draft in front of you to approve. It cannot approve anything itself.'),
  'core.reminder.create': t('Set a reminder', 'Sets a reminder for you. Recued sends it once, at the time chosen.'),
  'core.reminder.list': t('List your reminders', 'Lists the reminders still to come, soonest first.'),
  'core.reminder.update': t('Change a reminder', 'Changes the words or the time of a reminder still to come.'),
  'core.reminder.cancel': t('Cancel a reminder', 'Cancels a reminder still to come, so it never goes off.'),
  'core.notification.recipe-callback': t('Nudge a connected AI app', 'Tells an AI app that an answer it asked for may have changed. The app must ask again to see anything.'),

  // ── Tasks, notes and more
  'core.work-entity.note.create': t('Create a note', 'Adds a note. It goes on your server unless the recipe picks a connected app.'),
  'core.work-entity.note.update': t('Change a note', 'Changes the fields of a note.'),
  'core.work-entity.note.delete': t('Delete a note', 'Deletes a note.'),
  'core.work-entity.task.create': t('Create a task', 'Adds a task. It goes on your server unless the recipe picks a connected app.'),
  'core.work-entity.task.update': t('Change a task', 'Changes the fields of a task.'),
  'core.work-entity.task.delete': t('Delete a task', 'Deletes a task.'),
  'core.work-entity.task.mark-done': t('Mark a task done', 'Ticks a task off as done.'),
  'core.work-entity.task.mark-reminder-fired': t('Mark a reminder task as sent', 'Marks a reminder kept as a task as sent, so it is no longer due.'),
  'core.work-entity.commitment.create': t('Create a commitment', 'Adds a commitment: a promise you made, or one made to you.'),
  'core.work-entity.commitment.propose': t('Suggest a commitment', 'Suggests a commitment for you to check. It is only added once you say yes.'),
  'core.work-entity.commitment.update': t('Change a commitment', 'Changes the details of a commitment.'),
  'core.work-entity.commitment.cancel': t('Cancel a commitment', 'Marks a commitment as cancelled.'),
  'core.work-entity.commitment.fulfill': t('Mark a commitment kept', 'Marks a commitment as kept, or opens a closed one again.'),
  'core.work-entity.project.create': t('Create a project', 'Adds a project. It goes on your server unless the recipe picks a connected app.'),
  'core.work-entity.project.update': t('Change a project', 'Changes the fields of a project.'),
  'core.work-entity.project.archive': t('Archive a project', 'Moves a project to the archive.'),
  'core.work-entity.booking.create': t('Create a booking', 'Adds a booking: who the customer is, when it is, and what it is worth.'),
  'core.work-entity.booking.update': t('Change a booking', 'Changes a booking, which is also how a booking is cancelled or finished.'),
  'core.work-entity.booking.delete': t('Delete a booking', 'Deletes a booking.'),
  'core.work-entity.asset.create': t('Add a thing you own', 'Adds a thing you keep track of, like a car or a device, and where its facts came from.'),
  'core.work-entity.asset.update': t('Change a thing you own', 'Changes the facts about a thing you keep track of.'),
  'core.work-entity.asset.delete': t('Delete a thing you own', 'Deletes a thing you keep track of, with its readings.'),
  'core.work-entity.asset.observe': t('Record a reading', 'Lets a recipe record a reading, like a meter value, for a thing you own. It records only what you allowed.'),
  'core.work-entity.list': t('List tasks, notes and more', 'Lets a recipe list the items of one kind: tasks, notes, commitments, projects, bookings or things you own.'),
  'core.work-entity.get': t('Read one task, note or more', 'Lets a recipe read one item, like a task or a note, by its id.'),
  'core.work-entity.read': t('Read tasks, notes and more', 'Lets an AI read and search your tasks, notes, commitments, projects, bookings and things you own. Each kind also needs its own data switch.'),
  'core.work-entity.campaign.review': t('Read shared campaigns', 'Lets Marketing Desk list shared campaigns. You share public finds and company samples separately. Your private notes stay in Recued.'),
  'core.work-entity.campaign.decide': t('Keep or dismiss a campaign find', 'Lets Marketing Desk ask to keep a group of finds, dismiss one find or decide on one company. You allow decisions separately for each review. Nothing is sent or posted.'),
  'core.work-entity.approval-workflow.continue': t('Carry on a job a customer accepted', 'After you approve, finishes a task, keeps a commitment or starts a saved recipe that a customer accepted.'),
  'core.work-entity.customer-invoice.credit': t('Credit a customer invoice', 'After you check it, records a credit on an invoice and lowers what is still owed.'),
  'core.work-entity.customer-invoice.credit.correct': t('Correct an invoice credit', 'After you check it, undoes a credit on an invoice and can add a new one in its place.'),
  'core.work-entity.customer-refund.apply': t('Record a customer refund', 'After you check it, records a refund to a customer.'),
  'core.work-entity.customer-refund.correct': t('Correct a customer refund', 'After you check it, undoes a wrong refund record and can add a new one in its place.'),
  'core.work-entity.customer-account-payment.apply': t('Record a customer payment', 'After you check it, records a payment from a customer across the invoices it pays.'),
  'core.work-entity.customer-account-payment.correct': t('Correct a customer payment', 'After you check it, corrects or cancels how a payment was split across invoices.'),
  'core.work-entity.customer-payment.correct': t('Correct an invoice payment', 'After you check it, corrects or cancels one payment and fixes what the invoice still owes.'),
  'core.work-entity.quote-completion.review': t('Close or reopen a finished job', 'After you approve, closes the task for work the customer accepted, or reopens it for changes.'),
  'core.work-entity.quote-signoff.release': t('Release an accepted quote', 'After you approve, turns an accepted quote into a task and an invoice.'),

  // ── Situations
  'core.situation.read': t('Read what is going on', 'Reads a short, ranked picture of what is going on around a time. Each kind of item also needs its own switches.'),
  'core.situation.prefetch': t('Look ahead before each chat turn', 'Lets Recued add a short picture of what is going on to your chat before the AI answers.'),
  'core.situation.record': t('Record your day', 'Lets an AI record what you did or skipped on a day, in your words. Each day it records waits for your yes.'),
  'core.situation.occasion-update': t('Change an occasion', 'Lets an AI rename, move or mute an occasion you made in Yours. It can also say whether it is private, change its place or add a step. A safety, legal or travel reminder stays on, and each change waits for your yes.'),
  // D-407 slice 1 — the chat's new occasion.
  'core.situation.occasion-create': t('Add an occasion', 'Lets an AI add a date of yours that matters, like a doctor\'s appointment or a reunion. It sets who and where, whether it is private, its reminders and the steps before it. Each one waits for your yes.'),

  // ── Memory, notes on records, links and history
  'core.memory.annotation.create': t('Add a note to a record', 'Sticks a small labelled fact onto a record, like a contact or an email.'),
  'core.memory.annotation.delete': t('Remove notes from records', 'Removes the labelled facts that this recipe stuck onto records.'),
  'core.memory.annotation.list': t('List notes on records', 'Lists the labelled facts stuck onto records.'),
  'core.memory.annotation.search': t('Search notes on records', 'Searches the words in the labelled facts stuck onto records.'),
  'core.memory.link.create': t('Link two records', 'Records that two things belong together, like an email and the contact who sent it.'),
  'core.memory.link.delete': t('Remove links', 'Removes the links between records that match, whoever made them.'),
  'core.memory.link.list': t('List links', 'Lists the links between records.'),
  'core.memory.timeline.read': t('Read the timeline of a record', 'Lists everything about one person or thing in date order: mail, events, notes and more.'),
  'core.audit.read': t('Read run history', 'Lets an AI read what your recipes did, and when.'),
  'core.memory.write': t('Save to your memory', 'Lets an AI save a fact to your memory, or forget one it saved. You see each one and can undo it.'),
  'core.memory.read': t('Read your memory', 'Lets an AI search the facts and notes saved in your memory.'),
  'core.recall.search': t('Search past conversations', 'Lets your own chat find what was said in earlier conversations. An AI app cannot use it.'),

  // ── Worked-out facts
  'core.data.enrichment.upsert': t('Save a worked-out fact', 'Saves a fact Recued worked out about a record, like a score or a summary.'),
  'core.data.enrichment.list': t('List worked-out facts', 'Lists the facts Recued worked out about records, newest first.'),
  'core.data.enrichment.read': t('Read worked-out facts', 'Lets an AI read the facts Recued worked out about a record.'),
  'core.data.enrichment.vector-search': t('Search facts by meaning', 'Lets an AI find worked-out facts that mean something close to what it asks.'),
  'core.data.enrichment.describe': t('See which facts exist', 'Lets an AI see the kinds of facts Recued works out, and what each one holds.'),

  // ── Calendar
  'core.data.calendar.get': t('Read one calendar event', 'Reads one event from the copy of your calendar on your server.'),
  'core.data.calendar.list': t('List calendar events', 'Lists events from one calendar, or from all of them, in time order.'),
  'core.data.calendar.search': t('Search calendar events', 'Searches the titles, notes and places of your events.'),
  'core.data.calendar.stat': t('Check a calendar event', 'Checks whether an event exists and reads its time and status, without the details.'),
  'core.data.calendar.create': t('Create a calendar event', 'Adds an event to one of your calendars.'),
  'core.data.calendar.update': t('Change a calendar event', 'Changes an event on one of your calendars.'),
  'core.data.calendar.delete': t('Delete a calendar event', 'Deletes an event from one of your calendars.'),
  'core.data.calendar.rsvp': t('Answer an invitation', 'Says yes, no or maybe to a meeting invitation, for you.'),

  // ── Form answers and webhooks
  'core.data.form-response.list': t('List form answers', 'Lists the answers to your forms that you accepted.'),
  'core.data.form-response.get': t('Read one form answer', 'Reads one answer to a form that you accepted.'),
  'core.data.form-response.set-state': t('Move a form answer along', 'Marks a form answer as in review, accepted, declined or a no-show.'),
  'core.webhook.event.get': t('Read a webhook message', 'Lets the recipe a webhook started read the message that started it.'),
  'core.webhook.conversation.track': t('Track a GitHub conversation', 'Lets a GitHub webhook update your private review. It sends nothing to GitHub.'),

  // ── Peers
  'core.peer.ask': t('Ask the owner of another server', 'Puts one question to the owner of another Recued server, then waits for the answer.'),
  'core.peer.receive-ask': t('Take questions from a peer', 'Lets another Recued server put a question to you. You see it and choose the answer.'),
  'core.peer.receive-answer': t('Take answers from a peer', 'Lets the answer to a question you sent come back from that server.'),
  'core.storage.exchange.status': t('Check a question sent to a peer', 'Checks what happened to a question you sent to another server.'),

  // ── Shared store
  'core.storage.shared.write': t('Save a value', 'Saves a value under a name in the shared store, where recipes keep notes between runs.'),
  'core.storage.shared.compare-and-set': t('Save a value only if unchanged', 'Saves a value only if nobody changed it since it was read.'),
  'core.storage.shared.patch': t('Change part of a value', 'Changes some fields of a saved value and leaves the rest.'),
  'core.storage.shared.read': t('Read a value', 'Reads one saved value by its name.'),
  'core.storage.shared.delete': t('Delete a value', 'Deletes one saved value.'),
  'core.storage.shared.delete-prefix': t('Delete values by name', 'Deletes every saved value whose name starts the same way.'),
  'core.storage.shared.list': t('List values', 'Lists the saved values whose names start the same way.'),
  'core.storage.shared.search': t('Search values', 'Searches the words in saved values.'),

  // ── Files
  'core.storage.file.read': t('Read a file', 'Reads what is in one file in a connected folder.'),
  'core.storage.file.write': t('Write a file', 'Saves a file into a connected folder.'),
  'core.storage.file.delete': t('Delete a file', 'Deletes one file from a connected folder.'),
  'core.storage.file.get': t('Read one stored file', 'Reads one file stored on your server, by its id.'),
  'core.storage.file.list': t('List files', 'Lists the files in a connected folder.'),
  'core.storage.file.move': t('Move a file', 'Moves a file to another place.'),
  'core.storage.file.stat': t('Check a file', 'Checks whether a file exists and reads its size and date, without what is in it.'),
  'core.storage.file.describe': t('Look up one file', 'Reads one file\'s name, type, size and folder, by its id, without what is in it.'),
  'core.storage.file.persist': t('Keep a file a step made', 'Keeps a file that a recipe step made, so it is not thrown away when the run ends.'),
  'core.storage.file.read-temp': t('Read a file a step made', 'Reads a file that an earlier step in the same run made.'),
  'core.storage.file.put-ref': t('Copy a file into a folder', 'Writes a stored file into a named place in a connected folder.'),
  'core.storage.file.folders': t('List your folders', 'Lists your connected folders, and whether a file can be saved into each one.'),
  'core.storage.file.save-to-folder': t('Save a file into a folder', 'Saves a stored file, like an email attachment, into the folder you named.'),
  'core.storage.file.render-markdown-template': t('Fill in a document template', 'Fills a Markdown template with a few set values, like a name and a date.'),
  'core.storage.file.scan': t('Check files for viruses', 'Checks files with the virus scan installed on this server. The recipe stops unless every file is clean.'),
  'core.storage.file.set-scan-status': t('Record a virus scan result', 'Marks a received file as clean or flagged, after a virus scan.'),
  'core.storage.file.fetch-remote': t('Fetch files from connected apps', 'Lets Recued fetch what is in a file from a connected app, like a cloud drive. It applies to the whole server.'),
  'core.storage.csv.filter': t('Save matching spreadsheet rows', 'Saves the rows of a CSV file that match into a new file.'),
  'core.storage.csv.rows': t('Search a spreadsheet', 'Returns the rows of a CSV file that match, and saves nothing.'),
  'core.storage.csv.stats': t('Sum up a spreadsheet', 'Counts the rows of a CSV file and sums up each column.'),
  'core.storage.csv.columns': t('Read spreadsheet columns', 'Reads the column names of a CSV file.'),
  'core.storage.csv.inspect': t('Inspect a spreadsheet', 'Reads column names, row counts and a small sample from a CSV file. Saves nothing.'),
  'core.storage.csv.transform': t('Create a spreadsheet from other files', 'Filters, joins, compares or sums up CSV files and saves a new file. The source files stay the same.'),
  'core.storage.ics.read': t('Read a calendar file', 'Reads a calendar file, like an emailed invitation, and saves nothing.'),
  'core.storage.data-file-read': t('Read a received file', 'Reads a file your server received, like an email attachment.'),

  // ── Kitchen
  'core.kitchen.draft.import': t('Import source into Kitchen', 'Adds recipe or pack source as a draft for you to review. It does not install or run it.'),
  'core.kitchen.draft.list': t('List Kitchen drafts', 'Lists drafts created through this connection without returning their source.'),
  'core.kitchen.draft.get': t('Read Kitchen draft source', 'Reads source from a draft created through this connection.'),
  'core.kitchen.draft.update': t('Update Kitchen draft source', 'Saves edited source to a draft created through this connection, checking its revision. It does not install or run it.'),
  'core.kitchen.draft.from_job': t('Make a recipe from a job', 'Makes a recipe draft of a job this connection recorded, for your review. It does not install or run it.'),
  // ── Schedules
  'core.schedule.prompt': t('Scheduled prompts', 'Lets your own chat create and manage scheduled AI requests.'),
  'core.schedule.recipe': t('Schedule recipes', 'Lets your own chat set a recipe to run later or on a timer. An AI app cannot schedule recipes.'),

  // ── Selling
  'core.seller.offer.ensure': t('Set up a draft offer', 'Sets up a draft of something to sell. It cannot make the offer live.'),
  'core.seller.offer.attach-fulfillment': t('Link an offer to its recipe', 'Links an offer to the recipe that delivers it.'),
  'core.seller.offer.get': t('Read an offer', 'Reads one of your offers.'),
  'core.seller.offer.list': t('List offers', 'Lists your offers.'),
  'core.seller.order.open': t('Open an order', 'Opens an order for one purchase of an offer.'),
  'core.seller.order.get': t('Read an order', 'Reads one order.'),
  'core.seller.order.list': t('List orders', 'Lists your orders.'),
  'core.seller.order.quote': t('Price an order', 'Sets the price of an order that is not paid yet.'),
  'core.seller.order.attach-payment': t('Link a checkout to an order', 'Links the checkout of your payment provider to an order, which then waits for payment.'),
  'core.seller.order.confirm-payment': t('Confirm an order was paid', 'Marks an order as paid. Nothing else can.'),
  'core.seller.order.confirm-renewal-payment': t('Confirm a renewal was paid', 'Marks the order for one renewal as paid, one order for each billing period.'),
  'core.seller.order.confirm-refund': t('Confirm an order was refunded', 'Marks an order as refunded. Nothing else can.'),
  'core.seller.order.attach-artifact': t('Attach what was delivered', 'Attaches the finished work the customer paid for to the order.'),
  'core.seller.order.transition': t('Move an order along', 'Moves an order to its next step, like delivering, complete or cancelled.'),
  'core.seller.order.link-work-entity': t('Link an order to a task', 'Links an order to the task or commitment for the work.'),
  'core.seller.order.link-customer': t('Link an order to a customer', 'Links a paid order to the customer who got access.'),
  'core.seller.tier.get': t('Read a price tier', 'Reads one of your price tiers.'),
  'core.seller.tier.list': t('List price tiers', 'Lists your price tiers.'),
  'core.seller.customer-access.issue': t('Give a customer access', 'Gives a paying customer access, or gives them more time.'),
  'core.seller.customer-access.extend': t('Extend the access of a customer', 'Gives a customer more time.'),
  'core.seller.customer-access.swap-tier': t('Move a customer to another tier', 'Moves a customer to another price tier.'),
  'core.seller.customer-access.close': t('End the access of a customer', 'Ends the access of a customer.'),
  'core.customer.status': t('Let a customer check their access', 'Lets a customer see the state of their own access.'),

  // ── Triggers
  'core.watch.time': t('Run only at set times', 'Lets a recipe run only on chosen days or hours.'),
  'core.watch.time-relative': t('Run before or after a date', 'Starts a recipe when the time comes near a date on a record, like a day before a meeting.'),
  'core.watch.http': t('Watch a web page', 'Starts a recipe when a web page changes.'),

  // ── Browser
  'core.dom.read': t('Read from a web page', 'Reads text from a web page open in your browser, through the Browser Bridge.'),
  'core.dom.write': t('Type into a web page', 'Types into a web page open in your browser, through the Browser Bridge.'),
  'core.dom.inspect': t('See a whole web page', 'Reads a web page open in your browser, with its links, buttons and form fields, through the Browser Bridge. Password and card fields come back empty.'),
  'core.dom.click': t('Click on a web page', 'Clicks a link or a button, or presses a key, on a web page in your browser. It goes through the Browser Bridge. A click or a key can send, post or delete, and cannot be undone.'),
  'core.dom.act': t('Act on web pages', 'Reads, types, clicks and sends forms on web pages in your browser, through the Browser Bridge. It does several steps at once, across tabs. A click or a sent form cannot be undone.'),
  'core.dom.tabs': t('See your open tabs', 'Lists the tabs open in your browser on a site, with their titles, through the Browser Bridge. It can list the ones showing an address.'),
  'core.dom.bridges': t('See your paired browsers', 'Lists Browser Bridge IDs, names and connection status. Reads no pages and changes nothing.'),
  'core.dom.open': t('Open a web page', 'Opens a web page in a new tab of your browser, through the Browser Bridge. The page is asked for as you, signed in, and the address can carry data to that site.'),
  'core.dom.scroll': t('Scroll a web page', 'Scrolls a web page in your browser a screen at a time. It goes through the Browser Bridge, so what loads as you scroll shows. Changes nothing on the page.'),
  'core.dom.wait': t('Wait for a web page', 'Waits until part of a web page open in your browser shows or goes, through the Browser Bridge. Changes nothing on the page.'),
  'core.dom.table': t('Read a table on a web page', 'Reads a table on a web page open in your browser as rows of text, through the Browser Bridge. Password and card fields come back empty.'),
  'core.dom.download': t('Save a file from a web page', 'Saves a file a web page in your browser links to, such as a PDF, among your files. It goes through the Browser Bridge and fetches the file as the page would, signed in as you are.'),
  'core.dom.screenshot': t('Take a screenshot of a web page', 'Takes a picture of a web page open in your browser, through the Browser Bridge. The Bridge brings its tab to the front for a moment. The picture shows the page as you see it. Needs "Allow screenshots" in the Bridge\'s side panel.'),
  'core.dom.read-image-line': t('Read a line in a browser image', 'Finds a visible label in a browser screenshot using local OCR. Sends the matched region to the configured vision model. Needs "Allow screenshots" in the Browser Bridge.'),
  // D-345 — the HTTP Toolkit: your server's own fetch, no browser.
  'core.http.get': t('Get a web address', 'Your server fetches a public web address and answers what the site sent: its status, type and text, or JSON. Nothing of yours is sent with it, and only public addresses are fetched, never one on your own network.'),
  'core.http.read': t('Read a web address', 'Your server fetches a public web page and answers its text, as you would read it. Nothing of yours is sent, so a page that needs you signed in is read in your browser instead.'),
  'core.http.download': t('Download a file from a web address', 'Your server downloads a file from a public web address and keeps it among your files. It takes files up to 25 MB, to read or use from there. Nothing of yours is sent with it.'),
};

// ────────────────────────────────────────────────────────────────
// The AI tools (Tier-1), and what else each one needs
// ────────────────────────────────────────────────────────────────

const WORK_READ_NEEDS: readonly Tier1ToolNeed[] = [
  { entry: 'core.work-entity.read' },
  { entry: `${COLLECTION_GRANT_PREFIX}task`, when: 'for tasks', kind: 'task' },
  { entry: `${COLLECTION_GRANT_PREFIX}note`, when: 'for notes', kind: 'note' },
  { entry: `${COLLECTION_GRANT_PREFIX}commitment`, when: 'for commitments', kind: 'commitment' },
  { entry: `${COLLECTION_GRANT_PREFIX}project`, when: 'for projects', kind: 'project' },
  { entry: `${COLLECTION_GRANT_PREFIX}booking`, when: 'for bookings', kind: 'booking' },
  { entry: `${COLLECTION_GRANT_PREFIX}asset`, when: 'for things you own', kind: 'asset' },
];

const CRM_LIVE_NOTE = 'To search the CRM itself, the search switch of that CRM must be on too.';

/** What a goal suggests of an automation (D-419 §5.12), as its approval's title opens. */
const GOAL_SUGGEST_WORDS: Readonly<Record<GoalSuggests, string>> = { add: 'Add', change: 'Change', switch_on: 'Switch on', switch_off: 'Switch off' };

/** The kind of thing a work tool adds or changes, as an approval names it. */
const WORK_KIND_WORDS: Readonly<Partial<Record<WorkEntityKind, string>>> = {
  task: 'a task', note: 'a note', commitment: 'a commitment', project: 'a project', asset: 'a thing you own', booking: 'a booking',
};
/** 2026-12-16 (D-342 §81; the pursuits demo's fifth year) — a pursuit, and a milestone on its path, are assets of their own
 *  type and no thing the owner owns, so a change to one names it as what it is: "Mark a milestone reached", where the
 *  wedding's ending read "Change a thing you own" on the evening the owner wrote "Mum cried". A change names only the
 *  record's id, so what it is comes from its ask's name for its `kind` (`workAskLabels` reads the record:
 *  `{ kind: { asset: 'Milestone' } }`) or, without that, from an argument only a pursuit takes. */
export const PURSUIT_NOUNS = ['Pursuit', 'Milestone'] as const;
export type PursuitNoun = typeof PURSUIT_NOUNS[number];
const PURSUIT_NOUN_WORDS: Readonly<Record<PursuitNoun, string>> = { Pursuit: 'a pursuit', Milestone: 'a milestone' };
/** The arguments `work.update` takes for pursuits alone (their descriptions say "Pursuits only"; `private`, "Occasions and
 *  pursuits", is a pursuit's on an asset). A test holds this list to the tool's: it first missed `milestone_ideas`. */
const PURSUIT_ONLY_UPDATE_ARGS = [
  'ended_as', 'end_pause', 'how_often', 'days', 'evening', 'milestone_ideas', 'milestone', 'private',
] as const;
const pursuitNounOf = (tool: string, call: Readonly<Record<string, unknown>>, labels?: unknown): PursuitNoun | undefined => {
  if ((tool !== 'work.create' && tool !== 'work.update') || call.kind !== 'asset') return undefined;
  // Read off a stored hold, so a malformed name names nothing.
  const kinds = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? (labels as Record<string, unknown>).kind : undefined;
  const named = kinds !== null && typeof kinds === 'object' && !Array.isArray(kinds) && Object.hasOwn(kinds, 'asset')
    ? (kinds as Record<string, unknown>).asset : undefined;
  if ((PURSUIT_NOUNS as readonly unknown[]).includes(named)) return named as PursuitNoun;
  if (tool === 'work.create') return call.type !== PURSUIT_CLASS_ID ? undefined : call.milestone === true ? 'Milestone' : 'Pursuit';
  return PURSUIT_ONLY_UPDATE_ARGS.some((key) => call[key] !== undefined) ? 'Pursuit' : undefined;
};
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A day as a card names it: "Thu 6 Nov". */
const dayWords = (day: string): string => {
  const at = new Date(`${day}T12:00:00Z`);
  return `${DAY_NAMES[at.getUTCDay()]} ${at.getUTCDate()} ${MONTH_NAMES[at.getUTCMonth()]}`;
};
/** D-343 slice 2 — a day's records as its card lists them: the user's words for what they did,
 *  and for what they skipped. 2026-12-04 — one kept on another day than the call's (`day`) names it: "Ran the half
 *  marathon (Sun 11 Apr)", under "Record your day, Sat 17 Apr". */
const recordsByOutcome = (records: unknown, outcome: 'done' | 'skipped' | 'said_no', day?: unknown): string[] => (Array.isArray(records) ? records : [])
  .flatMap((record: unknown) => {
    const row = record !== null && typeof record === 'object' && !Array.isArray(record) ? record as Record<string, unknown> : {};
    if (row.outcome !== outcome || typeof row.title !== 'string') return [];
    // 2026-12-06 (D-342 §36) — with why, in their words, when they gave it, as the morning reads it.
    const why = typeof row.reason === 'string' && row.reason.trim() ? ` (${row.reason.trim().replace(/\s+/gu, ' ')})` : '';
    // 2026-12-08 (D-342 §51) — and until when, for a no to a pursuit until a day: "Piano, until Fri 1 Jan (moving house)".
    const until = typeof row.until === 'string' && isAssetDate(row.until) ? `, until ${dayWords(row.until)}` : '';
    return [typeof row.day === 'string' && isAssetDate(row.day) && row.day !== day ? `${row.title} (${dayWords(row.day)})${until}${why}` : `${row.title}${until}${why}`];
  });
/** D-343 (the owner, 2026-11-14: "it takes up two approvals which should have been just one") — the
 *  records of an `episode.record` call that tick a task off: each one done that cites a task, in the
 *  owner's words. The call ticks them off with the record, so the day is one approval.
 *  2026-12-24 (D-343 §10.61; the owner: "yes go ahead, close bills and bookings too") — and what else its yes closes, a
 *  bill or another commitment, a booking: those the ask names (`closes`), as only the server knows which can be closed (a
 *  renewal waits for its new date). */
export const episodeRecordTickOffs = (args: unknown, labels?: unknown): string[] => {
  const records = args !== null && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>).records : undefined;
  // The task by its own name when the ask was given it ("Spanish lesson"), else the owner's words.
  const given = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? labels as Record<string, unknown> : {};
  const nameOf = (id: unknown, named: unknown = given.item): string | undefined => {
    if (typeof id !== 'string' || named === null || typeof named !== 'object' || !Object.hasOwn(named, id)) return undefined;
    const name = (named as Record<string, unknown>)[id];
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : undefined;
  };
  return (Array.isArray(records) ? records : []).flatMap((record: unknown) => {
    const row = record !== null && typeof record === 'object' && !Array.isArray(record) ? record as Record<string, unknown> : {};
    const item = row.item !== null && typeof row.item === 'object' && !Array.isArray(row.item) ? row.item as Record<string, unknown> : {};
    if (row.outcome !== 'done' || typeof row.title !== 'string') return [];
    const closes = item.collection === 'task' ? nameOf(item.id) ?? row.title : nameOf(item.id, given.closes);
    return closes === undefined ? [] : [closes];
  });
};
/** 2026-12-24 (D-343 §10.63) — the names a call's labels list under `key`: what a day's record opens again that it kept as done
 *  (`reopens`), the days whose records a change corrects (`corrects`), or (§10.66) what it takes off the day (`takes_off`). */
const labelledNames = (labels: unknown, key: 'reopens' | 'corrects' | 'takes_off' | 'skips_of' | 'pauses'): string[] => {
  const names = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? (labels as Record<string, unknown>)[key] : undefined;
  if (names === null || typeof names !== 'object' || Array.isArray(names)) return [];
  return Object.values(names as Record<string, unknown>).filter((name): name is string => typeof name === 'string' && name.trim() !== '');
};
/** A record's words without the "did" / "didn't" / "did not" its heading already says, first letter
 *  raised: "Didn't call the plumber" → "Call the plumber". Words that are nothing else stay. */
const withoutOutcomeVerb = (title: string): string => {
  const rest = title.replace(/^\s*(?:did\s+not|didn['’]t|did)\s+/iu, '');
  return rest === '' || rest === title ? title : `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
};
/** D-343 (2026-11-15) — what a day already holds when its record is asked for (the ask's
 *  `recorded_before` labels, in the order kept), at most five and how many more. */
export const episodeRecordEarlier = (labels?: unknown): string[] => {
  const earlier = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? (labels as Record<string, unknown>).recorded_before : undefined;
  if (earlier === null || typeof earlier !== 'object' || Array.isArray(earlier)) return [];
  const lines = Object.values(earlier as Record<string, unknown>).filter((line): line is string => typeof line === 'string' && line.trim() !== '');
  return lines.length > 5 ? [...lines.slice(0, 5), `${lines.length - 5} more`] : lines;
};
/** 2026-11-30 — the pursuits a day's evening asked about that its record leaves out (the ask's `left_out` labels), each
 *  by its name, a private one as "Pursuit in Yours". The model was told once and sent it again: the owner sees what it
 *  does not say before saying yes. */
export const episodeRecordLeftOut = (labels?: unknown): string[] => {
  const left = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? (labels as Record<string, unknown>).left_out : undefined;
  if (left === null || typeof left !== 'object' || Array.isArray(left)) return [];
  return Object.values(left as Record<string, unknown>).filter((name): name is string => typeof name === 'string' && name.trim() !== '');
};
/** 2026-11-30 — the pursuits a day's records count toward (the ask's `counts_toward` labels), each by its name, a private
 *  one as "Pursuit in Yours": those the model cited and those its words named (`linkByName`), so the owner sees a link,
 *  or a wrong one, before saying yes. */
export const episodeRecordCountsToward = (labels?: unknown): string[] => {
  const toward = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? (labels as Record<string, unknown>).counts_toward : undefined;
  if (toward === null || typeof toward !== 'object' || Array.isArray(toward)) return [];
  return Object.values(toward as Record<string, unknown>).filter((name): name is string => typeof name === 'string' && name.trim() !== '');
};
/** 2026-12-26 — the pursuits a day's skipped records are about, nothing done toward them that day (the ask's `skips_of`
 *  labels), each by its name: shown so a wrong link is seen before the yes, and never as what the day counts toward. */
export const episodeRecordSkipsOf = (labels?: unknown): string[] => labelledNames(labels, 'skips_of');
/** 2026-12-26 — the pursuits a no until a day holds off (the ask's `pauses` labels), each by its name. "Hurt my knee, no
 *  running for two weeks" was "Said no: Running, until Thu 4 Feb", and nothing said that its yes also stops the walks. */
export const episodeRecordPauses = (labels?: unknown): string[] => labelledNames(labels, 'pauses');
/** D-343 slice 5 — a day's records as its checklist: what was done, then what was skipped, each in
 *  the owner's words and in the order the call gives them. The card that records them shows it once
 *  they are kept ("✓ Ran 5 km · – Spanish lesson, skipped"). */
export const episodeRecordChecklist = (args: unknown): Array<{ title: string; outcome: 'done' | 'skipped' | 'said_no' }> => {
  const call = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  // 2026-12-06 (D-342 §36) — and what they said no to, last, so the owner sees each before saying yes.
  return (['done', 'skipped', 'said_no'] as const).flatMap(outcome => recordsByOutcome(call.records, outcome, call.day).map(title => ({ title, outcome })));
};
/** 2026-12-25 (D-343 §10.66) — whether an `episode.record` call only takes something off a day already recorded: it names what to
 *  leave out, and no record. ⛔ Such a call is not the record of a day: it ends no evening's close, takes none of what the owner
 *  said that evening off the waiting list, and replaces no record that waits for them. */
export const episodeRecordOnlyLeavesOut = (args: unknown): boolean => {
  const call = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  return Array.isArray(call.left_out) && call.left_out.length > 0 && !(Array.isArray(call.records) && call.records.length > 0);
};
/** D-329 — what one call of an AI tool does, in the owner's words: the tool's title, or
 *  for the work tools the kind of thing it adds or changes ("Change a thing you own"). A
 *  held call's ask, its card and the chat's reply name it so. `undefined` for a name that
 *  is no AI tool. `labels`, the names its ask was given (`ApprovalValueLabels`), say what a
 *  pursuit's change is about (D-342 §81); without them its arguments do, as far as they can. */
export const tier1CallTitle = (tool: string, args: unknown, labels?: unknown): string | undefined => {
  const call = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  // D-410 slice 4a, part 2 — an AI automation's reply: no AI tool of the owner's (it has no switch), named by what it does.
  // 2026-12-24 — a follow-up (slice 12a) answers nobody's email: it follows up the owner's own.
  if (tool === AI_AUTOMATION_REPLY_TOOL) {
    return call.reminder === true ? 'Send a reminder' : call.follow_up === true ? 'Follow up on your email' : 'Reply to an email';
  }
  // D-410 slice 12g, its second part, its third step — its reply under a comment, which everyone can read (ruling 35).
  if (tool === AI_AUTOMATION_COMMENT_REPLY_TOOL) return call.discord_channel ? 'Reply to a message on Discord' : 'Reply under a comment on your video';
  // D-419 slice 3 — an email a goal wrote: no AI tool of the owner's either.
  if (tool === GOAL_EMAIL_TOOL) return call.answers !== undefined ? 'Reply to an email' : 'Send an email';
  // D-419 §5.8 — a question with a name in it that the goal read.
  if (tool === GOAL_LOOK_UP_TOOL) return 'Ask the web a question';
  // D-419 slice 4 — what a goal suggests about an automation, by its name.
  if (tool === GOAL_SUGGEST_TOOL) {
    const verb = typeof call.do === 'string' && Object.hasOwn(GOAL_SUGGEST_WORDS, call.do) ? GOAL_SUGGEST_WORDS[call.do as GoalSuggests] : 'Change';
    return `${verb} the automation${typeof call.automation === 'string' ? ` “${call.automation}”` : ''}`;
  }
  if (!Object.hasOwn(TIER1_TOOL_GUIDE, tool)) return undefined;
  if (tool === 'calendar.create' && isPursuitDays(call.repeat_weekly_on)) return 'Add a weekly calendar event';
  if (tool === 'calendar.create' && Array.isArray(call.repeat_monthly_on) && call.repeat_monthly_on.length > 0) {
    return `Add a ${Number(call.repeat_every_months ?? 1) > 1 ? 'repeating' : 'monthly'} calendar event`;
  }
  const words = typeof call.kind === 'string' && Object.hasOwn(WORK_KIND_WORDS, call.kind)
    ? WORK_KIND_WORDS[call.kind as WorkEntityKind] : undefined;
  // D-407 slice 1 (§4.1, Q4) — a new occasion, and whether it is private, which the owner sees before saying yes.
  if (tool === 'work.create' && call.kind === 'occasion') return call.private === true ? 'Add a private occasion' : 'Add an occasion';
  // D-342 slice 4 — a pursuit is an asset of its own type, and no thing the owner owns.
  // 2026-12-16 (D-342 §81) — nor is a milestone, which is one too.
  const pursuit = pursuitNounOf(tool, call, labels);
  if (words !== undefined && tool === 'work.create') return pursuit !== undefined ? `Add ${PURSUIT_NOUN_WORDS[pursuit]}` : `Add ${words}`;
  // D-343 slice 2 — the day the records are for, as the card heads them ("Record your day, Thu 6 Nov").
  // D-343 (the owner's day audit, 2026-11-15) — a comma, not "·": the title is read inside a sentence
  // too ("The AI in your Telegram chat wants to record your day, Sun 15 Nov:").
  // 2026-12-25 (D-343 §10.66) — one that only takes something off a day already recorded changes its record.
  if (tool === 'episode.record') {
    return `${episodeRecordOnlyLeavesOut(args) ? 'Change your day’s record' : 'Record your day'}`
      + `${typeof call.day === 'string' && isAssetDate(call.day) ? `, ${dayWords(call.day)}` : ''}`;
  }
  // D-343 slice 1 — an occasion made in Yours, which is no work row.
  if (tool === 'work.update' && call.kind === 'occasion') return call.muted === true ? 'Stop an occasion’s reminders' : 'Change an occasion';
  // D-343 slice 1 (ruling 15) — a mail fact closed, in the words its grants use.
  if (tool === 'work.update' && call.kind === 'mail_fact') {
    return call.state === 'no_show' ? 'Mark a reservation a no-show' : call.state === 'cancelled' ? 'Mark a mail fact cancelled'
      : call.done === true ? 'Mark a mail fact done' : 'Change a mail fact';
  }
  // 2026-12-16 (D-342 §81) — a pursuit's or a milestone's change by what it is, and its ending in Yours's words for it
  //   (Reached, Let go).
  if (pursuit !== undefined && tool === 'work.update') {
    const one = PURSUIT_NOUN_WORDS[pursuit];
    return call.ended_as === 'reached' ? `Mark ${one} reached` : call.ended_as === 'let_go' ? `Let ${one} go` : `Change ${one}`;
  }
  if (words !== undefined && tool === 'work.update') {
    // D-343 slice 1 — a commitment is kept or cancelled, in the words its grants use.
    if (call.kind === 'commitment' && call.done === true) return 'Mark a commitment kept';
    // 2026-12-24 (D-343 §10.63) — one closed by mistake, open again.
    if ((call.kind === 'commitment' || call.kind === 'task') && call.done === false) return `Reopen ${words}`;
    if (call.kind === 'commitment' && call.state === 'cancelled') return 'Cancel a commitment';
    // D-343 slice 1 — how a booking went, or its new time.
    if (call.kind === 'booking') {
      const ended = { completed: 'Mark a booking completed', no_show: 'Mark a booking a no-show', cancelled: 'Cancel a booking' };
      if (typeof call.state === 'string' && Object.hasOwn(ended, call.state)) return ended[call.state as keyof typeof ended];
      if (call.starts_at !== undefined) return 'Move a booking';
    }
    // 2026-12-25 — a lent thing that came back.
    if (call.kind === 'asset' && call.returned === true) return 'Record that a lent thing is back';
    return call.done === true ? 'Tick a task off' : `Change ${words}`;
  }
  if (tool === 'contact.write') {
    return typeof call.target_id === 'string' && call.target_id.trim() !== '' ? 'Change a contact' : 'Add a contact';
  }
  return TIER1_TOOL_GUIDE[tool as Tier1ToolName].title;
};

/** 2026-12-23 — one title for several calls that are asked about together: theirs where they share it, else the one for what every
 *  call carries alike. It was the first call's, so a weekly class with a visit to the dentist was "Add a weekly calendar event",
 *  and a booking cancelled with another one moved, "Cancel 2 bookings". Undefined where one call of the tool has no title. */
export const tier1SharedTitle = (
  calls: ReadonlyArray<{ readonly tool: string; readonly args: unknown; readonly labels?: unknown }>,
): string | undefined => {
  const [lead, ...others] = calls;
  if (lead === undefined) return undefined;
  const title = tier1CallTitle(lead.tool, lead.args, lead.labels);
  if (others.every((call) => tier1CallTitle(call.tool, call.args, call.labels) === title)) return title;
  const given = (args: unknown): Record<string, unknown> =>
    args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const alike = Object.fromEntries(Object.entries(given(lead.args)).filter(([key, value]) =>
    others.every((call) => JSON.stringify(given(call.args)[key]) === JSON.stringify(value))));
  // A milestone with a pursuit is a pursuit; either with a thing the owner owns, a thing.
  const nouns = calls.map((call) => pursuitNounOf(call.tool, given(call.args), call.labels));
  const noun = nouns.includes(undefined) ? undefined : nouns.includes('Pursuit') ? 'Pursuit' : nouns[0];
  return tier1CallTitle(lead.tool, alike, noun === undefined ? undefined : { kind: { asset: noun } });
};

/** The kinds a call's title names, and how several of them read. Longest first, so "a thing you
 *  own" is never read as something shorter. */
const TITLE_KIND_PLURALS: ReadonlyArray<readonly [string, string]> = [
  ['a thing you own', 'things you own'], ['a commitment', 'commitments'], ['a reservation', 'reservations'],
  ['an occasion', 'occasions'], ['a mail fact', 'mail facts'], ['a booking', 'bookings'], ['a project', 'projects'],
  ['a milestone', 'milestones'], ['a pursuit', 'pursuits'], ['a contact', 'contacts'], ['a task', 'tasks'], ['a note', 'notes'],
  // 2026-12-23 — "Add a weekly calendar event, 3 times" read as one event added three times.
  ['a repeating calendar event', 'repeating calendar events'], ['a monthly calendar event', 'monthly calendar events'],
  ['a weekly calendar event', 'weekly calendar events'], ['a calendar event', 'calendar events'],
  ['a saved fact', 'saved facts'],
  ['a scheduled request', 'scheduled requests'], ['an AI request', 'AI requests'], ['a recipe', 'recipes'],
];
const kindIn = (title: string): readonly [string, string, number] | undefined => {
  for (const [one, many] of TITLE_KIND_PLURALS) {
    // A whole phrase only: "an occasion’s reminders" names no occasion to count.
    const at = ` ${title} `.indexOf(` ${one} `);
    if (at !== -1) return [one, many, at];
  }
  return undefined;
};
/** A held call's title for several of them, as a message names them (D-343, the owner 2026-11-14:
 *  "the approval message can be more human friendly"): "Tick off 2 tasks", "Add 3 notes". A title
 *  that names no kind it can count says how many times: "Record your day, Sat 14 Nov, 2 times". */
export const tier1CallsTitle = (title: string, count: number): string => {
  if (count <= 1) return title;
  if (title === 'Tick a task off') return `Tick off ${String(count)} tasks`;
  const kind = kindIn(title);
  return kind === undefined ? `${title}, ${String(count)} times`
    : `${title.slice(0, kind[2])}${String(count)} ${kind[1]}${title.slice(kind[2] + kind[0].length)}`;
};
/** A switch's name for any number of its calls: "Change a task" → "Change tasks". */
export const tier1KindsPhrase = (title: string): string => {
  const kind = kindIn(title);
  return kind === undefined ? title : `${title.slice(0, kind[2])}${kind[1]}${title.slice(kind[2] + kind[0].length)}`;
};

/** What a work tool's call names by its `id`, in the owner's words. */
const WORK_KIND_NOUNS: Readonly<Partial<Record<WorkEntityKind | 'occasion' | 'mail_fact', string>>> = {
  task: 'Task', note: 'Note', commitment: 'Commitment', project: 'Project', asset: 'Thing', booking: 'Booking', occasion: 'Occasion',
  mail_fact: 'Mail fact',
};
/** Whether a field of a held call's details is the record it is about ("Task: Call the plumber"),
 *  which a message names by its name alone. */
export const isTier1RecordLabel = (label: string): boolean =>
  label === 'title' || label === 'name' || label === 'Event' || label === 'Contact' || label === 'Saved fact' || label === 'Day'
  || label === 'Recipe' || label === 'Scheduled request'
  || Object.values(WORK_KIND_NOUNS).includes(label) || (PURSUIT_NOUNS as readonly string[]).includes(label);
/** D-336 slice G (§3.9) — a held save's conflicts as an approval lists them, after its
 *  arguments: what it contradicts, in memory or (slice S) among the saves asked while it
 *  waits, the same fact saved already (slice J), asked already (slice O) or asked again after
 *  it, and what else memory holds on the same thing, each by the note's summary. Read
 *  defensively, as off a stored hold: anything else names nothing. */
export const memorySaveConflictRows = (conflicts: unknown): Record<string, string> => {
  if (!Array.isArray(conflicts)) return {};
  const summaries = (kind: string): string[] => conflicts.flatMap((conflict: unknown) => {
    if (conflict === null || typeof conflict !== 'object' || Array.isArray(conflict)) return [];
    const { kind: its, summary } = conflict as { kind?: unknown; summary?: unknown };
    return its === kind && typeof summary === 'string' && summary.trim() !== '' ? [`"${summary.trim()}"`] : [];
  });
  const rows: Record<string, string> = {};
  const contradicts = summaries('contradicts');
  if (contradicts.length > 0) rows.Contradicts = contradicts.join(' · ');
  // Slice S — and a save asked while this one waits that it contradicts. True however
  // either is answered meanwhile, as "Asked already" is.
  const contradictsAsked = summaries('contradicts_asked');
  if (contradictsAsked.length > 0) rows['Contradicts what was asked'] = contradictsAsked.join(' · ');
  const already = summaries('saved_already');
  if (already.length > 0) rows['Saved already'] = already.join(' · ');
  // D-336 slice O — a save of the same fact asked before this one. True however that one
  // is answered meanwhile, so a card approved after its twin still says it rightly.
  const asked = summaries('asked_already');
  if (asked.length > 0) rows['Asked already'] = asked.join(' · ');
  // Slice O's open item — and one asked after this one, while this one waits (the owner:
  // "Asked again").
  const again = summaries('asked_again');
  if (again.length > 0) rows['Asked again'] = again.join(' · ');
  const also = summaries('also_in_memory');
  if (also.length > 0) rows['Also in memory'] = also.join(' · ');
  return rows;
};

/** D-407 slice 1 — "Blood test, 7 days before" for each step of an occasion a call carries. */
const occasionStepWords = (steps: unknown): string[] => (Array.isArray(steps) ? steps : []).flatMap((step) => {
  if (step === null || typeof step !== 'object' || Array.isArray(step)) return [];
  const { title, days_before } = step as { title?: unknown; days_before?: unknown };
  if (typeof title !== 'string' || typeof days_before !== 'number') return [];
  return [`${title}, ${days_before === 0 ? 'on the day' : `${String(days_before)} day${days_before === 1 ? '' : 's'} before`}`];
});
/** D-407 slice 1 (§4.1, Q4, Q6) — a new occasion as its approval lists it. Private is always said, the default
 *  too, so a health one the AI made private is seen before it is kept. A person the call names who is no contact
 *  yet reads as new (`value_labels.people`, `workAskLabels`): the save adds them. */
/** An occasion's alert as its card says it: "2 hours before", "at the time". */
const occasionAlertCardWords = (minutes: number): string => minutes === 0 ? 'At the time'
  : minutes === 1440 ? '1 day before' : minutes % 60 === 0 ? `${String(minutes / 60)} hour${minutes === 60 ? '' : 's'} before` : `${String(minutes)} minutes before`;
/** D-407 slice 4 (U4, §4.1) — where an occasion's own event goes, as its card says it: Recued only, or the calendar the
 *  owner chose, which only the server knows (`value_labels.in_calendar.true`, `workAskLabels`). A new occasion the AI
 *  left it out of goes in that calendar, so its card says so as well: the owner sees both before saying yes. Undefined,
 *  no row, when nothing says where. */
const occasionCalendarWords = (inCalendar: boolean, labels: unknown): string | undefined =>
  inCalendar ? approvalValueLabel(labels, 'in_calendar', 'true') : 'Recued only, no calendar entry';
const occasionCreateRows = (args: Readonly<Record<string, unknown>>, labels?: ApprovalValueLabels): Record<string, unknown> => {
  const rows: Record<string, unknown> = {};
  if (typeof args.title === 'string') rows.Occasion = args.title;
  // D-407 slice 2 — its time of day and "whenever the last one says", which this card left out.
  if (typeof args.on === 'string') rows.Date = `${isAssetDate(args.on) ? dayWords(args.on) : args.on}${
    typeof args.time === 'string' ? ` at ${args.time}${typeof args.time_zone === 'string' ? ` (${args.time_zone})` : ''}` : ''}${
    args.repeat === 'yearly' ? ', every year' : args.repeat === 'after_each' ? ', then whenever the last one says' : ''}`;
  // D-407 — its alert before that time, sent by the occasion itself.
  if (typeof args.alert_minutes_before === 'number') rows.Alert = occasionAlertCardWords(args.alert_minutes_before);
  // D-407 slice 4 (U4) — Recued only, or its event in the calendar chosen, whether the AI said so or left it out.
  const calendar = occasionCalendarWords(args.in_calendar !== false, labels);
  if (calendar !== undefined) rows.Calendar = calendar;
  const known = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? (labels as Record<string, unknown>).people : undefined;
  const names = known !== null && typeof known === 'object' && !Array.isArray(known) ? known as Record<string, unknown> : {};
  const people = (Array.isArray(args.people) ? args.people : []).filter((person): person is string => typeof person === 'string');
  if (people.length > 0) rows.People = people.map((person) => typeof names[person] === 'string' ? names[person] as string : person).join(', ');
  if (typeof args.where === 'string') rows.Where = args.where;
  rows.Private = args.private === true ? 'Yes' : args.private === false ? 'No, shown by name'
    : people.length > 0 ? 'Yes, a person is in it' : 'No, shown by name';
  const steps = occasionStepWords(args.steps);
  if (steps.length > 0) rows.Steps = steps.join(' · ');
  const before = (Array.isArray(args.remind_days_before) ? args.remind_days_before : []).filter((days): days is number => typeof days === 'number');
  rows.Reminders = before.length > 0
    ? `${before.map(String).join(' and ')} day${before.length === 1 && before[0] === 1 ? '' : 's'} before, and on the day`
    : 'A week before, and on the day';
  return rows;
};
/** A day as an approval says it, with its year: "Tue 12 Jan 2027". */
export const approvalDayWords = (day: string): string => `${dayWords(day)} ${day.slice(0, 4)}`;
/** The lines the server put on an approval under `group`, a group of labels that names no argument. */
const labelLines = (labels: unknown, group: string): string[] => {
  const known = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? (labels as Readonly<Record<string, unknown>>)[group] : undefined;
  return known === null || typeof known !== 'object' || Array.isArray(known) ? []
    : Object.values(known).filter((line): line is string => typeof line === 'string' && line !== '');
};
/** 2026-12-23 — what is on the calendars already at the time of an event to be added or moved, on its approval: the row, and the
 *  group of labels the server puts its lines in ("History, 11:30–12:45, on all 12 dates"). No row when nothing is. */
export const SAME_TIME_ROW = 'At the same time';
export const SAME_TIME_LABELS = 'same_time';
/** An event's rows with that one after its times. */
const withSameTime = (rows: Record<string, unknown>, labels: unknown): Record<string, unknown> => {
  const lines = labelLines(labels, SAME_TIME_LABELS);
  if (lines.length === 0) return rows;
  const times = ['Last date', 'end_at', 'start_at'].find((key) => Object.hasOwn(rows, key));
  const said = { [SAME_TIME_ROW]: lines.join(' · ') };
  return times === undefined ? { ...rows, ...said }
    : Object.fromEntries(Object.entries(rows).flatMap(([key, value]) => [[key, value], ...(key === times ? Object.entries(said) : [])]));
};
/** 2026-12-24 — the alert an event's write asks for, as its approval says it: "15 minutes before", "None". Undefined, no row, for a call
 *  that says nothing of it. An alert that cannot be read is shown as the call has it; its own check refuses it. */
const eventAlertWords = (value: unknown, isAllDay: boolean): string | undefined => {
  try {
    const minutes = calendarAlertArg(value);
    return minutes === undefined ? undefined : minutes === null ? 'None' : calendarAlertWords(minutes, isAllDay);
  } catch { return String(value); }
};
/** 2026-12-23 — a repeating event as its approval lists it: its days and its time in one row, then its first and last
 *  date and how many that makes, in place of a start, an end and the repeat's own fields. The rest of what the call
 *  carries follows as it is. Undefined for an event that happens once. */
const repeatingEventRows = (args: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined => {
  const repeated = calendarRepeatedCall(args);
  if (repeated === undefined) return undefined;
  const { first, last, count } = repeated.dates;
  const worded: readonly string[] = ['summary', 'start_at', 'end_at', 'is_all_day', 'alert_minutes_before', ...CALENDAR_CREATE_REPEAT_ARGS];
  const rest = Object.fromEntries(Object.entries(args).filter(([key]) => !worded.includes(key)));
  const alert = eventAlertWords(args.alert_minutes_before, args.is_all_day === true);
  return { ...(args.summary !== undefined ? { summary: args.summary } : {}), Repeats: repeated.words, 'First date': approvalDayWords(first),
    'Last date': last === undefined ? 'None: it has no end' : `${approvalDayWords(last)}${count === undefined ? '' : ` (${String(count)} date${count === 1 ? '' : 's'})`}`,
    ...(alert !== undefined ? { Alert: alert } : {}), ...rest };
};
/** 2026-12-23 — when an event is, as an approval says it, on one clock: "Fri 15 Jan 2027, 10:00–11:00", "Fri 15 Jan 2027, 22:00 –
 *  Sat 16 Jan 2027, 06:00", and an all-day event by its days, "Mon 29 Mar 2027, all day". One with no end by its start.
 *  Undefined where its times or the clock cannot be read. */
export const approvalEventTime = (
  event: { readonly start_at?: unknown; readonly end_at?: unknown; readonly is_all_day?: unknown }, zone: string,
): string | undefined => {
  const { start_at, end_at } = event;
  if (typeof start_at !== 'number' || typeof end_at !== 'number') return undefined;
  try {
    if (event.is_all_day === true) {
      const { first, last } = allDayEventDays({ start_at, end_at });
      return `${approvalDayWords(first)}${last === first ? '' : ` – ${approvalDayWords(last)}`}, all day`;
    }
    const from = calendarWallClockValue(start_at, zone), to = calendarWallClockValue(end_at, zone);
    if (from === '' || to === '') return undefined;
    const said = (wall: string): string => `${approvalDayWords(wall.slice(0, 10))}, ${wall.slice(11)}`;
    return end_at <= start_at ? said(from) : from.slice(0, 10) === to.slice(0, 10) ? `${said(from)}–${to.slice(11)}` : `${said(from)} – ${said(to)}`;
  } catch { return undefined; }
};
/** A repeat's dates in a few words: "From 12 Jan to 30 Mar 2027 (12 dates)". Its line names the weekday already. */
const repeatDatesWords = ({ first, last, count }: CalendarRepeatDates): string => {
  const day = (date: string, year: boolean): string => `${dayWords(date).replace(/^\S+ /u, '')}${year ? ` ${date.slice(0, 4)}` : ''}`;
  return last === undefined ? `From ${day(first, true)}, with no end` : last === first ? `Only on ${day(first, true)}`
    : `From ${day(first, first.slice(0, 4) !== last.slice(0, 4))} to ${day(last, true)} (${String(count)} dates)`;
};
/** 2026-12-23 — one event's write where a card lists several, each in a line (the owner: "go ahead", to the day and time on each): its
 *  name and when it is, "Football practice, every Tue, 11:00–12:30", and in `rest` what else its approval lists, for beneath it: a
 *  repeat's dates, the place, what a change changes. `zone` is the reader's clock; an event on another one says so. What is on
 *  the calendar at its time (`SAME_TIME_ROW`) is the card's to say. Undefined for any other write. */
export interface CalendarWriteLine { readonly line: string; readonly rest: readonly string[] }
export const calendarWriteLine = (
  tool: string, args: unknown, labels: ApprovalValueLabels | undefined, zone: string,
): CalendarWriteLine | undefined => {
  if ((tool !== 'calendar.create' && tool !== 'calendar.update') || args === null || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const call = args as Readonly<Record<string, unknown>>;
  const adds = tool === 'calendar.create';
  const lead = adds ? 'summary' : 'Event';
  const { args: rows, labels: names } = tier1CallDetails(tool, call, labels);
  if (typeof rows[lead] !== 'string') return undefined;
  const clock = typeof call.timezone === 'string' && calendarWallClockValue(0, call.timezone) !== '' ? call.timezone : zone;
  const repeated = adds ? calendarRepeatedCall(call) : undefined;
  const when = repeated !== undefined ? `${repeated.words.charAt(0).toLowerCase()}${repeated.words.slice(1)}` : approvalEventTime(call, clock);
  // What the line says already, or the card does.
  const said = new Set([lead, SAME_TIME_ROW, ...(call.timezone === zone ? ['timezone'] : []),
    ...(when === undefined ? [] : ['start_at', 'end_at', 'is_all_day', 'Repeats', 'First date', 'Last date'])]);
  const rest = Object.entries(rows).flatMap(([key, value]) => {
    const empty = value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
    // A new event's empty field sets nothing; a change's may clear one.
    if (said.has(key) || (adds && empty)) return [];
    const words = approvalValueLabel(names, key, value) ?? (empty ? '(empty)'
      : key.endsWith('_at') ? approvalEventTime({ start_at: value, end_at: value }, clock) : undefined)
      ?? (typeof value === 'string' ? value : JSON.stringify(value));
    return [`${tier1DetailLabel(key)}: ${words}`];
  });
  const name = approvalValueLabel(names, lead, rows[lead]) ?? rows[lead];
  return adds ? { line: when === undefined ? name : `${name}, ${when}`, rest: [...(repeated !== undefined ? [repeatDatesWords(repeated.dates)] : []), ...rest] }
    : { line: name, rest: [...(when !== undefined ? [`New time: ${when}`] : []), ...rest] };
};
/** D-419 slice 2 (§5.3, §5.11) — a goal as its approval lists it, from what the server read before it asked
 *  (`goalAskLabels`): what measures it, what that is today, where it has to get to, the automations that serve it, what
 *  Recued does on it itself (slice 3) and what each still asks. One that nothing would work on says so. */
const goalStartRows = (args: Readonly<Record<string, unknown>>, labels?: ApprovalValueLabels): Record<string, unknown> => {
  const rows: Record<string, unknown> = {};
  // Where the server could read none of it, the call's own words stand in.
  const row = (name: string, group: string, called: readonly unknown[] = []): void => {
    const read = labelLines(labels, group); const list = read.length > 0 ? read : called.filter((value) => value !== undefined && value !== null && value !== '').map(String);
    if (list.length > 0) rows[name] = list.length === 1 ? list[0] : list;
  };
  if (typeof args.goal === 'string') rows.Goal = args.goal;
  if (typeof args.waits_on === 'string' && args.waits_on.trim() !== '') rows['Waits on'] = args.waits_on;
  row('Measured by', 'measured_by', [args.question ?? args.number]);
  row('Today', 'today', [args.question === undefined ? undefined : args.today]);
  row('Target', 'target', [args.target]);
  if (typeof args.by === 'string') rows.By = isAssetDate(args.by) ? `${dayWords(args.by)} ${args.by.slice(0, 4)}` : args.by;
  row('Automations', 'automations', Array.isArray(args.automations) ? args.automations : []);
  rows.Automations ??= args.works === false ? 'None yet, so nothing works on it until you add one' : 'None yet';
  row('Recued\'s own work', 'work', [args.works === false ? 'None: it only watches' : undefined]);
  row('Reads by itself', 'reads', Array.isArray(args.may_use) ? args.may_use : []);
  row('Does not read', 'closed', Array.isArray(args.may_not_use) ? args.may_not_use : []);
  row('Still asks you first', 'asks');
  return rows;
};
/** 2026-12-23 — what the owner has a goal told, and which goal, by its words; and (2026-12-31, D-419 §5.13) what it may read from
 *  then on that it does not now, or not any more. */
const goalTellRows = (args: Readonly<Record<string, unknown>>, labels?: ApprovalValueLabels): Record<string, unknown> => {
  const rows: Record<string, unknown> = { Goal: approvalValueLabel(labels, 'goal', args.goal) ?? args.goal, 'You tell it': args.text };
  // Where the server read the goal, a source that changes nothing has no row. Where it could not, the call's own words stand in.
  const read = labels?.goal !== undefined;
  for (const [name, group, called] of [['It may read from now on', 'opens', args.may_use], ['It may not read any more', 'closes', args.may_not_use]] as const) {
    const list = read ? labelLines(labels, group) : Array.isArray(called) ? called.map(String) : [];
    if (list.length > 0) rows[name] = list.length === 1 ? list[0] : list;
  }
  return rows;
};
/** The tools whose approval says what a schedule runs, or which recipe stops, and every argument of theirs its rows say. */
const SCHEDULE_TOOLS: ReadonlySet<string> = new Set<Tier1ToolName>(['recipe.schedule', 'recipe.stop',
  'schedule.run_prompt', 'schedule.update', 'schedule.pause', 'schedule.resume', 'schedule.remove']);
const SCHEDULE_ARGS: ReadonlySet<string> = new Set(['recipe_id', 'run_id', 'dish_id', 'schedule_id', 'title', 'prompt', 'mode',
  'cron_expression', 'run_at', 'time_zone', 'enabled', 'notify_on_done', 'expected_revision']);
/** 2026-12-23 — what a schedule runs and when, as its approval lists it: the recipe or the saved request by its name and the times in
 *  words, both from the server (`scheduleAskLabels`), without a date or a repeat its mode does not use. One read "Recipe id:
 *  acme/weekly-report · Mode: recurring · Cron expression: 0 8 * * 1", and a pause "Schedule id: ps_1f0c · Expected revision: 3".
 *  An argument it does not know is shown as the call has it. Undefined for any other tool. */
const scheduleCallRows = (tool: string, args: Readonly<Record<string, unknown>>, labels?: ApprovalValueLabels): Record<string, unknown> | undefined => {
  if (!SCHEDULE_TOOLS.has(tool)) return undefined;
  const named = (key: string): unknown => approvalValueLabel(labels, key, args[key]) ?? args[key];
  // A one-off is told by its date, a repeat by its times, and a change of clock alone by that.
  const when = args.mode === 'one_shot' ? 'run_at' : ['cron_expression', 'run_at', 'time_zone'].find((key) => args[key] !== undefined) ?? 'run_at';
  const plain = when === 'cron_expression' && typeof args[when] === 'string' ? describeCron(args[when]) : args[when];
  // `recipe.schedule` takes no clock, so one sent to it anyway is not said to be its.
  const zone = tool === 'recipe.schedule' ? undefined : args.time_zone;
  const runs = approvalValueLabel(labels, when, args[when])
    ?? (when !== 'time_zone' && typeof plain === 'string' && typeof zone === 'string' ? `${plain} (${zone})` : plain);
  const changes = tool === 'schedule.update';
  const rows: ReadonlyArray<readonly [string, unknown]> = [
    ['Recipe', named('recipe_id')], ['Run id', args.run_id], ['Dish', args.dish_id], ['Scheduled request', named('schedule_id')],
    [changes ? 'New name' : 'title', args.title], [changes ? 'New times' : 'Runs', runs],
    ['Status', args.enabled === false ? 'Off until you turn it on' : undefined],
    ['Notifies you when it finishes', args.notify_on_done === undefined ? undefined : args.notify_on_done === true ? 'Yes' : 'No'],
    // Last: it can be long, and a message cuts what is.
    [changes ? 'New request' : 'Request', args.prompt],
  ];
  return Object.fromEntries([...rows.filter(([, value]) => value !== undefined && value !== null && value !== ''),
    ...Object.entries(args).filter(([key]) => !SCHEDULE_ARGS.has(key))]);
};
/** 2026-12-16 (D-342) — an argument's name as an approval shows it, in the card's words, which a message in Telegram,
 *  Slack or email now uses too: it printed the bare key ("ended_as: Reached", "how_often: Weekly") where the card said
 *  "Ended as: Reached". Moved here from the chat's card, which had them alone. Read with `Object.hasOwn`: a key that
 *  names something every object has (`constructor`) is no label. */
const TIER1_DETAIL_LABELS: Readonly<Record<string, string>> = {
  bcc: 'Bcc', body: 'Message', cc: 'Cc', content: 'Content', description: 'Description', due_at: 'Due', due_date: 'Due date',
  end_at: 'Ends', from: 'From', location: 'Location', message: 'Message', start_at: 'Starts', subject: 'Subject', title: 'Title',
  to: 'To',
};
export const tier1DetailLabel = (key: string): string => {
  const lower = key.toLowerCase();
  if (Object.hasOwn(TIER1_DETAIL_LABELS, lower)) return TIER1_DETAIL_LABELS[lower]!;
  const readable = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ').trim();
  if (readable.length === 0) return 'Detail';
  return readable.charAt(0).toUpperCase() + readable.slice(1);
};
/** 2026-12-16 (D-342) — a pursuit's target date, when its `dates` name it alone. */
const pursuitTargetOn = (dates: unknown): string | undefined => {
  if (dates === null || typeof dates !== 'object' || Array.isArray(dates)) return undefined;
  const on = (dates as Record<string, unknown>).target_on;
  return Object.keys(dates).length === 1 && isAssetDate(on) ? on : undefined;
};
/** 2026-12-16 (D-342) — a pursuit's own facts in words, by the names Yours gives them: the fifth year's check-in 3 asked
 *  "Attributes where i am: Just pieces, no scales". Only when its `attributes` hold nothing else, each words or cleared. */
const PURSUIT_FACT_NAMES: Readonly<Record<string, string>> = { horizon: 'Horizon', why: 'Why', where_i_am: 'Where I am', target: 'Target' };
const pursuitFacts = (attributes: unknown): ReadonlyArray<readonly [string, string | null]> | undefined => {
  if (attributes === null || typeof attributes !== 'object' || Array.isArray(attributes)) return undefined;
  const facts = Object.entries(attributes);
  if (facts.length === 0) return undefined;
  if (!facts.every(([key, value]) => Object.hasOwn(PURSUIT_FACT_NAMES, key) && (value === null || typeof value === 'string'))) return undefined;
  return facts.map(([key, value]) => [PURSUIT_FACT_NAMES[key]!, value as string | null] as const);
};
/** 2026-12-27 — what a thing reads now, one row for each: told "that's 4 sessions now", the approval said "Readings progress value:
 *  4" and "Readings progress unit: sessions". Only when each is a number with its unit, and the day it was read if one is given. */
const readingRows = (readings: unknown): ReadonlyArray<readonly [string, string]> | undefined => {
  if (readings === null || typeof readings !== 'object' || Array.isArray(readings)) return undefined;
  const rows = Object.entries(readings).map(([name, given]) => {
    if (given === null || typeof given !== 'object' || Array.isArray(given)) return undefined;
    const { value, unit, as_of, ...more } = given as Record<string, unknown>;
    if (typeof value !== 'number' || typeof unit !== 'string' || Object.keys(more).length > 0) return undefined;
    if (as_of !== undefined && typeof as_of !== 'string') return undefined;
    return [humanizeAskField(name), `${value.toLocaleString('en-US', { maximumFractionDigits: 20 })} ${unit}`.trim()
      + (as_of === undefined ? '' : `, as of ${isAssetDate(as_of) ? approvalDayWords(as_of) : as_of}`)] as const;
  });
  return rows.length > 0 && rows.every((row) => row !== undefined) ? rows : undefined;
};
/** 2026-12-23 — fields whose own name is no word of the owner's, as an approval names them: a task's text was its "Message", a
 *  promise's day "Promised for at", and a fact to forget a "Memory id". */
const WORK_FIELD_NAMES: Readonly<Record<string, string>> = {
  body: 'Details', project_id: 'Project', off_project_id: 'No longer under', returned: 'Back from', pursuit_ids: 'Counts toward', promised_for_at: 'Promised for', target_completion_at: 'Target date',
  counterparty_email: 'With', direction: 'Promised by',
};
const MEMORY_FIELD_NAMES: Readonly<Record<string, string>> = { body: 'Details', memory_id: 'Saved fact', despite_revoked: 'You marked this wrong', provenance_entity_ids: 'About' };
/** A change's fields: "Title: Read chapter 4" and "State: cancelled" read as what the thing is now. */
const WORK_CHANGE_NAMES: Readonly<Record<string, string>> = { title: 'New name', state: 'New status', on: 'New date', starts_at: 'New start', ends_at: 'New end' };
/** What a change takes away, said in the row it empties. */
const WORK_CLEARS: Readonly<Record<string, readonly [row: string, words: string]>> = {
  clear_due_at: ['Due', 'no due date'], clear_promised_for_at: ['Promised for', 'no date'],
  clear_target_completion_at: ['Target date', 'no date'], clear_pursuits: ['Counts toward', 'no pursuit'],
};
const WORK_VALUE_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  direction: { outbound: 'You', inbound: 'Them', internal: 'Your own team' }, state: { no_show: 'no-show' }, done: { true: 'Yes', false: 'No' },
  no_next: { true: 'There is none' },
  how_often: PURSUIT_HOW_OFTEN_WORDS,
};
const WORK_DAY_FIELDS: ReadonlySet<string> = new Set(['promised_for_at', 'target_completion_at', 'done_on', 'on']);
/** A birthday, "4 Mar 1990", or "4 Mar" where its year is not known (`--03-04`). */
const annualDateWords = (value: unknown): string | undefined => {
  const day = typeof value === 'string' ? value.trim().replace(/^-(?=-\d\d-\d\d$)/u, '2000') : '';
  return isAssetDate(day) ? `${dayWords(day).replace(/^\S+ /u, '')}${day === (value as string).trim() ? ` ${day.slice(0, 4)}` : ''}` : undefined;
};
/** A field's value in the owner's words, where the server gave none. */
const fieldValueWords = (tool: string, key: string, value: unknown): string | undefined => {
  if (tool === 'contact.write') return key === 'birthday' || key === 'anniversary' ? annualDateWords(value) : undefined;
  if (tool !== 'work.create' && tool !== 'work.update') return undefined;
  if (WORK_DAY_FIELDS.has(key)) return isAssetDate(value) ? approvalDayWords(value) : undefined;
  if (key === 'alert_minutes_before' && typeof value === 'number') return occasionAlertCardWords(value);
  return Object.hasOwn(WORK_VALUE_WORDS, key) ? approvalValueLabel(WORK_VALUE_WORDS, key, value) : undefined;
};
/** Whether a call's own title says it is done ("Tick a task off", "Mark a commitment kept") or not after all ("Reopen a
 *  task"), so its rows need not. */
const titleSaysDone = (tool: string, args: Readonly<Record<string, unknown>>, labels: unknown): boolean =>
  typeof args.done === 'boolean' && tier1CallTitle(tool, args, labels) !== tier1CallTitle(tool, { ...args, done: undefined }, labels);
/** D-329 — one call of an AI tool's arguments as an approval lists them: the record it
 *  changes named as what it is ("Thing: Family car", not "id: Family car"), and its `kind`
 *  left to the title, which already says it ("Change a thing you own"). The names recorded
 *  for its values (`value_labels`) move with their keys. Display only: the call itself is
 *  what runs, and a key the new name would overwrite keeps its own name. D-336 slice G: a
 *  held save's `memory_conflicts` follow its arguments ("Contradicts", "Saved already",
 *  "Asked already", "Also in memory"). */
export const tier1CallDetails = (
  tool: string,
  args: Readonly<Record<string, unknown>>,
  labels?: ApprovalValueLabels,
  conflicts?: unknown,
): { args: Record<string, unknown>; labels?: ApprovalValueLabels } => {
  // D-343 slice 2 — a day's records as a checklist: what was done and what was skipped. The day
  // is in the title.
  if (tool === 'episode.record') {
    // D-343 (the owner's day audit, 2026-11-15) — under "Done" and "Skipped" a record's own "did" /
    // "didn't" says it twice ("Skipped: Didn't call the plumber"): shown without it. The record keeps
    // the owner's words as they were said.
    const done = recordsByOutcome(args.records, 'done', args.day).map(withoutOutcomeVerb);
    const skipped = recordsByOutcome(args.records, 'skipped', args.day).map(withoutOutcomeVerb);
    // 2026-12-06 (D-342 §36) — and what they said no to, which the owner sees before saying yes.
    const saidNo = recordsByOutcome(args.records, 'said_no', args.day).map(withoutOutcomeVerb);
    // D-343 (the owner, 2026-11-14: one approval for the day) — a task recorded as done is ticked
    // off by the same call, and its ask says so.
    const ticks = episodeRecordTickOffs(args, labels);
    // 2026-12-24 (D-343 §10.63) — and what it opens again.
    const reopens = labelledNames(labels, 'reopens');
    // 2026-12-25 (D-343 §10.66) — and what the day keeps that comes off it.
    const removes = labelledNames(labels, 'takes_off');
    // D-343 (2026-11-15) — what the day already holds, recorded earlier from any conversation; a
    // record of the same item replaces its earlier one.
    const before = episodeRecordEarlier(labels);
    // 2026-11-30 — the pursuits it counts toward, and one its evening asked about that it says nothing of.
    const toward = episodeRecordCountsToward(labels);
    // 2026-12-26 — and those it only skips something of, by the word the evening's message has for them ("Pursuit: …").
    const skipsOf = episodeRecordSkipsOf(labels); const pauses = episodeRecordPauses(labels);
    const leftOut = episodeRecordLeftOut(labels);
    return { args: { ...(done.length > 0 ? { Done: done } : {}), ...(skipped.length > 0 ? { Skipped: skipped } : {}),
      ...(saidNo.length > 0 ? { 'Said no': saidNo } : {}), ...(removes.length > 0 ? { Removes: removes } : {}),
      ...(ticks.length > 0 ? { 'Ticks off': ticks } : {}), ...(reopens.length > 0 ? { 'Opens again': reopens } : {}), ...(toward.length > 0 ? { 'Counts toward': toward } : {}),
      ...(skipsOf.length > 0 ? { [skipsOf.length === 1 ? 'Pursuit' : 'Pursuits']: skipsOf } : {}), ...(pauses.length > 0 ? { Pauses: pauses } : {}), ...(before.length > 0 ? { 'Already recorded': before } : {}), ...(leftOut.length > 0 ? { 'Left out': leftOut } : {}) } };
  }
  if (tool === 'goal.start') return { args: goalStartRows(args, labels) };
  const scheduled = scheduleCallRows(tool, args, labels);
  if (scheduled !== undefined) return { args: scheduled };
  const repeating = tool === 'calendar.create' ? repeatingEventRows(args) : undefined;
  if (repeating !== undefined) return { args: withSameTime(repeating, labels) };
  if (tool === 'goal.tell') return { args: goalTellRows(args, labels) };
  // D-407 slice 1 — a new occasion in the owner's words: when, who, where, whether it is private, and what comes first.
  if (tool === 'work.create' && args.kind === 'occasion') return { args: occasionCreateRows(args, labels) };
  // A key's name on the approval, or `null` for a key the title already says.
  const shownAs: Record<string, string | null> = {};
  const noun = typeof args.kind === 'string' && Object.hasOwn(WORK_KIND_NOUNS, args.kind)
    ? WORK_KIND_NOUNS[args.kind as keyof typeof WORK_KIND_NOUNS] : undefined;
  // 2026-12-05 — a pursuit's Days of week, in words ("Mon–Fri", "Sat, Sun") rather than the list of names it carries.
  const pursuitDays = (tool === 'work.create' || tool === 'work.update') && args.kind === 'asset' && isPursuitDays(args.days)
    ? pursuitDaysWords(args.days) : undefined;
  if (tool === 'work.create' || tool === 'work.update') Object.assign(shownAs, WORK_FIELD_NAMES, tool === 'work.update' ? WORK_CHANGE_NAMES : {});
  if (tool === 'memory.write' || tool === 'memory.forget') Object.assign(shownAs, MEMORY_FIELD_NAMES);
  if (titleSaysDone(tool, args, labels)) shownAs.done = null;
  if (noun !== undefined && (tool === 'work.create' || tool === 'work.update')) {
    // 2026-12-16 (D-342 §81) — a pursuit or a milestone by what it is ("Milestone: Play at Ciara's wedding"), not "Thing".
    Object.assign(shownAs, { kind: null, id: pursuitNounOf(tool, args, labels) ?? noun, belongs_to: 'Part of',
      ...(pursuitDays !== undefined ? { days: null } : {}) });
    // D-343 — a due date named on the owner's clock reads as "Due"; with no such name it keeps its
    // key, which the renderer reads as a date (renamed, it would show the bare Unix ms).
    const dueNames = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? (labels as Record<string, unknown>).due_at : undefined;
    if (dueNames !== null && typeof dueNames === 'object' && Object.hasOwn(dueNames, String(args.due_at))) shownAs.due_at = 'Due';
  }
  // 2026-12-16 (D-342) — a new pursuit's type, and whether it is a milestone, are its title's to say ("Add a milestone"); a
  //   pursuit's target date reads as Yours shows it ("Target date: Sat 2 Jan 2027"), not "dates.target_on: 2027-01-02".
  const pursuit = pursuitNounOf(tool, args, labels);
  const targetOn = pursuit !== undefined ? pursuitTargetOn(args.dates) : undefined;
  const facts = pursuit !== undefined ? pursuitFacts(args.attributes) : undefined;
  if (pursuit !== undefined && tool === 'work.create') Object.assign(shownAs, { type: null, milestone: null });
  if (targetOn !== undefined) shownAs.dates = null;
  if (facts !== undefined) shownAs.attributes = null;
  const reads = args.kind === 'asset' && (tool === 'work.create' || tool === 'work.update') ? readingRows(args.readings) : undefined;
  if (reads !== undefined) shownAs.readings = null;
  if (tool === 'work.update' && args.kind === 'occasion') {
    Object.assign(shownAs, { private: 'Private', where: 'Where', time: 'New time', alert_minutes_before: 'Alert', no_next: 'Next one', add_steps: null, in_calendar: null });
  }
  // 2026-12-23 — asked to cancel a class, "Status: cancelled" read as if it was cancelled already, and "Summary" as no name.
  if (tool === 'calendar.update') Object.assign(shownAs, { source_id: 'Event', status: 'New status', summary: 'New name' });
  // 2026-12-24 — the alert, and whether it is every later date's too. Neither has a row in a call that says nothing of it.
  const event = tool === 'calendar.create' || tool === 'calendar.update';
  const alert = event ? eventAlertWords(args.alert_minutes_before, args.is_all_day === true) : undefined;
  if (event) Object.assign(shownAs, { alert_minutes_before: alert === undefined ? null : 'Alert', all_later_dates: args.all_later_dates === true ? 'Dates' : null });
  if (tool === 'contact.write') Object.assign(shownAs, { target_id: 'Contact', ...(typeof args.target_id === 'string' && args.target_id.trim() !== '' ? { name: 'New name' } : {}) });
  // Read off a stored hold, so a malformed value names nothing (`approvalValueLabel`).
  const known = labels !== null && typeof labels === 'object' && !Array.isArray(labels) ? labels : {};
  // Whom a lent thing is back from, when that is known; that it is back is the title's to say.
  if (!Object.hasOwn(known, 'returned')) shownAs.returned = null;
  const shown: Record<string, unknown> = {};
  const named: Record<string, Readonly<Record<string, string>>> = {};
  for (const [key, value] of Object.entries(args)) {
    // D-336 — a saved fact's claim reads as one line ("Mia, daughter of, Dana"), its
    // linked ends by the names recorded for them.
    if (tool === 'memory.write' && key === 'claim' && !Object.hasOwn(args, 'relationship')) {
      const line = memoryClaimArgLine(value, Object.hasOwn(known, key) ? known[key] : undefined);
      if (line !== undefined) {
        shown.relationship = line;
        continue;
      }
    }
    if (tool === 'work.update' && value === true && Object.hasOwn(WORK_CLEARS, key)) {
      const [row, words] = WORK_CLEARS[key]!;
      shown[row] = approvalValueLabel(known, key, value) ?? words;
      continue;
    }
    // The pursuits by name, without the count a list has ("2: Play the piano, Read music"). 2026-12-27 — and what a fact to save is about.
    if (Array.isArray(value) && (key === 'pursuit_ids' || (tool === 'memory.write' && key === 'provenance_entity_ids'))) {
      if (key === 'pursuit_ids' || value.length > 0) shown[(tool === 'memory.write' ? MEMORY_FIELD_NAMES : WORK_FIELD_NAMES)[key]!] = value.map((id) => approvalValueLabel(known, key, id) ?? id).join(', ');
      continue;
    }
    const renamed = Object.hasOwn(shownAs, key) ? shownAs[key] as string | null : key;
    if (renamed === null) continue;
    const as = renamed !== key && Object.hasOwn(args, renamed) ? key : renamed;
    shown[as] = value;
    const words = Object.hasOwn(known, key) ? undefined
      : event && key === 'alert_minutes_before' ? alert : event && key === 'all_later_dates' ? 'This date and all later ones' : fieldValueWords(tool, key, value);
    if (Object.hasOwn(known, key)) named[as] = known[key]!;
    else if (words !== undefined) named[as] = { [String(value)]: words };
  }
  if (pursuitDays !== undefined && !Object.hasOwn(shown, 'Days of week')) shown['Days of week'] = pursuitDays;
  if (targetOn !== undefined && !Object.hasOwn(shown, 'Target date')) shown['Target date'] = `${dayWords(targetOn)} ${targetOn.slice(0, 4)}`;
  for (const [name, value] of facts ?? []) if (!Object.hasOwn(shown, name)) shown[name] = value;
  // A reading by a name another row has already is told apart, never left out.
  for (const [name, value] of reads ?? []) shown[Object.hasOwn(shown, name) ? `${name} (reading)` : name] = value;
  // D-407 slice 1 — the steps a change adds to an occasion, in words.
  if (tool === 'work.update' && args.kind === 'occasion') {
    const steps = occasionStepWords(args.add_steps);
    if (steps.length > 0) shown['Adds steps'] = steps.join(' · ');
    // D-407 slice 4 — into the calendar chosen, or out of it, in words.
    const calendar = typeof args.in_calendar === 'boolean' ? occasionCalendarWords(args.in_calendar, labels) : undefined;
    if (calendar !== undefined) shown.Calendar = calendar;
  }
  // 2026-12-24 (D-343 §10.63) — and the day's record it corrects: one opened again that a day says they did.
  const corrects = tool === 'work.update' ? labelledNames(labels, 'corrects') : [];
  if (corrects.length > 0) shown['Also corrects'] = `Your record of ${corrects.join(', ')}`;
  if (tool === 'memory.write') {
    for (const [row, said] of Object.entries(memorySaveConflictRows(conflicts))) {
      if (!Object.hasOwn(shown, row)) shown[row] = said;
    }
  }
  // D-336 (spec §41) — the people the call carries, named wherever it carries them.
  if (Object.hasOwn(known, ANY_ARGUMENT)) named[ANY_ARGUMENT] = known[ANY_ARGUMENT]!;
  const listed = event ? withSameTime(shown, labels) : shown;
  // 2026-12-23 — the record first, wherever the AI wrote it: a new contact read "Email: ana@example.com · Ana Ruiz".
  const lead = Object.keys(listed).find(isTier1RecordLabel);
  const rows = lead === undefined ? listed : { [lead]: listed[lead], ...listed };
  return { args: rows, ...(Object.keys(named).length > 0 ? { labels: named } : {}) };
};
/** 2026-12-23 — several calls that one approval covers, for every place that lists them (Chat's card, a message, the Approvals page):
 *  the title that is true of each (`tier1SharedTitle`), and each one's rows, with what its own title says and that one does
 *  not. Asked to tick one task off and to move another, "Change 2 tasks" did not say which would be ticked off. */
export interface Tier1Call {
  readonly tool: string; readonly args: Readonly<Record<string, unknown>>; readonly labels?: ApprovalValueLabels; readonly conflicts?: unknown;
}
export const tier1CallsDetails = (calls: readonly Tier1Call[]): {
  title?: string; each: Array<{ args: Record<string, unknown>; labels?: ApprovalValueLabels }>;
} => {
  const title = tier1SharedTitle(calls);
  const each = calls.map(({ tool, args, labels, conflicts }) => {
    const details = tier1CallDetails(tool, args, labels, conflicts);
    if (tier1CallTitle(tool, args, labels) === title) return details;
    if (tool === 'episode.record' && isAssetDate(args.day)) return { ...details, args: { Day: approvalDayWords(args.day), ...details.args } };
    return { ...details, args: { ...details.args, ...(titleSaysDone(tool, args, labels) ? { Done: args.done === true ? 'Yes' : 'No' } : {}),
      ...(tool === 'work.create' && pursuitNounOf(tool, args, labels) === 'Milestone' ? { Milestone: 'Yes' } : {}) } };
  });
  return { ...(title !== undefined ? { title } : {}), each };
};

/** Every AI tool: what it does, and the other switches it checks first. An AI app,
 *  or your own chat, calls these by name. Recipes never do. */
export const TIER1_TOOL_GUIDE: Readonly<Record<Tier1ToolName, Tier1ToolGuide>> = {
  'contact.search': {
    title: 'Search your contacts',
    summary: 'Finds people in your contacts by name, email, phone, company or nickname.',
    needs: [{ entry: `${COLLECTION_GRANT_PREFIX}contact`, when: 'for your own contacts' }],
    note: CRM_LIVE_NOTE,
  },
  'contact.read': {
    title: 'Read the details of a contact',
    summary: 'Reads the title, birthday, address and relationship of one contact.',
    needs: [{ entry: `${COLLECTION_GRANT_PREFIX}contact` }],
  },
  'contact.write': {
    title: 'Add or change a contact',
    summary: "Adds a contact, or changes a contact's name, phone, company, birthday or anniversary. You approve each one.",
    needs: [{ entry: 'core.contact.write' }, { entry: `${COLLECTION_GRANT_PREFIX}contact` }],
    note: "A contact's relationship and privacy marks stay yours to set, in Contacts.",
  },
  'mail.search': {
    title: 'Search your mail',
    summary: 'Searches your mail by subject, sender, words or date.',
    needs: [{ entry: `${COLLECTION_GRANT_PREFIX}mail` }],
  },
  'mail.read': {
    title: 'Read an email',
    summary: 'Reads one email in full and lists its attachments.',
    needs: [
      { entry: `${COLLECTION_GRANT_PREFIX}mail` },
      { entry: `${COLLECTION_GRANT_PREFIX}file`, when: 'to list attachments' },
    ],
  },
  'document.search': {
    title: 'Search document contents',
    summary: 'Finds words inside saved files and attachments, with excerpts and file links.',
    needs: [
      { entry: `${COLLECTION_GRANT_PREFIX}file` },
      { entry: 'core.storage.data-file-read', when: 'to read text and verify saved matches' },
      { entry: 'core.storage.file.read-temp', when: 'to read converted documents' },
    ],
    note: 'Uses installed MarkItDown or Docling when conversion is needed. Shows files it could not search.',
  },
  'document.read': {
    title: 'Read a document',
    summary: 'Reads the text of a file, like an email attachment or a stored PDF.',
    needs: [
      { entry: `${COLLECTION_GRANT_PREFIX}file` },
      { entry: 'core.storage.data-file-read', when: 'for a plain text file' },
      { entry: 'core.storage.file.read-temp', when: 'for a document it converts' },
    ],
    note: 'To convert a document, the MarkItDown or Docling pack must be installed, with its convert switch on.',
  },
  'calendar.search': {
    title: 'Search your calendar',
    summary: 'Finds events by title, place or who is coming.',
    needs: [{ entry: `${COLLECTION_GRANT_PREFIX}calendar` }],
  },
  'memory.search': {
    title: 'Search your memory',
    summary: 'Finds facts and notes saved in your memory.',
    needs: [{ entry: 'core.memory.read' }],
  },
  'memory.relations': {
    title: 'Look up how to save a fact about someone',
    summary: 'Tells an AI how to save a fact about a person or a thing, like "Mia is Dana\'s daughter". Then one fact is saved the same way each time.',
    needs: [{ entry: 'core.memory.write' }],
  },
  'memory.write': {
    title: 'Save to your memory',
    summary: 'Saves a fact to your memory. You can see it and undo it.',
    needs: [{ entry: 'core.memory.write' }],
  },
  'memory.forget': {
    title: 'Forget a saved fact',
    summary: 'Forgets a fact the AI saved earlier. You can bring it back.',
    needs: [{ entry: 'core.memory.write' }],
  },
  'enrichment.search': {
    title: 'Search worked-out facts',
    summary: 'Finds facts Recued worked out about records, like a score or a summary.',
    needs: [],
    note: 'Each kind of fact also needs its own switch on the Records tab.',
  },
  'deal.search': {
    title: 'Search CRM deals',
    summary: 'Searches the deals copied from your CRM.',
    needs: [{ entry: `${COLLECTION_GRANT_PREFIX}contact`, when: 'to show the contact on a deal' }],
    note: CRM_LIVE_NOTE,
  },
  'account.search': {
    title: 'Search CRM accounts',
    summary: 'Searches the companies copied from your CRM.',
    needs: [],
    note: CRM_LIVE_NOTE,
  },
  'work.search': {
    title: 'Search tasks, notes and more',
    summary: 'Finds tasks, notes, commitments, projects, bookings and things you own.',
    needs: WORK_READ_NEEDS,
  },
  'work.read': {
    title: 'Read a task, note or more',
    summary: 'Reads one task, note, commitment, project, booking or thing you own in full.',
    needs: WORK_READ_NEEDS,
  },
  'situation.query': {
    title: 'Ask what is going on',
    summary: 'Gets a short, ranked picture of what is going on around a time.',
    needs: [{ entry: 'core.situation.read' }],
    note: 'Each kind of item in the picture also needs its own read switch and data switch.',
  },
  'work.type': {
    title: 'Look up a type of thing you own',
    summary: 'Tells an AI which dates and reminders a type of thing has, such as a passport, before it adds one.',
    needs: [{ entry: 'core.work-entity.asset.create' }],
  },
  'work.create': {
    title: 'Add a task, note or more',
    summary: 'Adds a task, note, commitment, project, thing you own or occasion.',
    needs: [
      { entry: 'core.work-entity.task.create', when: 'to add tasks', kind: 'task' },
      { entry: 'core.work-entity.note.create', when: 'to add notes', kind: 'note' },
      { entry: 'core.work-entity.commitment.create', when: 'to add commitments', kind: 'commitment' },
      { entry: 'core.work-entity.project.create', when: 'to add projects', kind: 'project' },
      { entry: 'core.work-entity.asset.create', when: 'to add things you own', kind: 'asset' },
      // D-407 slice 1 — the handler checks it for an occasion; the page could not show it.
      { entry: 'core.situation.occasion-create', when: 'to add occasions', kind: 'occasion' },
    ],
  },
  'calendar.create': {
    title: 'Add a calendar event',
    summary: 'Adds an event to your calendar, once or every week.',
    needs: [{ entry: 'core.data.calendar.create' }],
  },
  'calendar.update': {
    title: 'Change a calendar event',
    summary: 'Changes an event on your calendar.',
    needs: [{ entry: 'core.data.calendar.update' }],
  },
  'work.update': {
    title: 'Change a task, note or more',
    summary: 'Changes a task, note, commitment, project, booking, thing you own or occasion, or ticks a task off.',
    needs: [
      { entry: 'core.work-entity.task.update', when: 'to change tasks', kind: 'task' },
      { entry: 'core.work-entity.note.update', when: 'to change notes', kind: 'note' },
      { entry: 'core.work-entity.commitment.update', when: 'to change commitments', kind: 'commitment' },
      { entry: 'core.work-entity.project.update', when: 'to change projects', kind: 'project' },
      { entry: 'core.work-entity.asset.update', when: 'to change things you own', kind: 'asset' },
      { entry: 'core.work-entity.task.mark-done', when: 'to tick a task off', kind: 'task' },
      // 2026-12-24 (D-343 §10.61) — checked since D-343 slice 1 and not listed: with `episode.record` naming the first,
      //   switching it off would have said only that tool stops.
      { entry: 'core.work-entity.commitment.fulfill', when: 'to mark a commitment kept', kind: 'commitment' },
      { entry: 'core.work-entity.commitment.cancel', when: 'to cancel a commitment', kind: 'commitment' },
      // The handler checks these two as well; the page could not show them (D-343, D-407).
      { entry: 'core.work-entity.booking.update', when: 'to change bookings', kind: 'booking' },
      { entry: 'core.situation.occasion-update', when: 'to change occasions', kind: 'occasion' },
    ],
    // `mailFactCloseOps`: the switches depend on the fact, so no fixed need can name them.
    note: 'Closing something from your email, like a bill or a parcel, makes the item it becomes. That needs the '
      + 'switches for a commitment (a bill), a booking (a reservation) or a task (anything else).',
  },
  'episode.record': {
    title: 'Record your day',
    summary: 'Records what you did or skipped on a day, in your words. It ticks off tasks you did, marks bills and other commitments kept, and '
      + 'marks bookings completed. If you say one was not done after all, it opens it again. If you want something skipped left out, it takes '
      + 'that off the day.',
    needs: [
      { entry: 'core.situation.record' },
      { entry: 'core.work-entity.task.mark-done', when: 'to tick off a task you did' },
      { entry: 'core.work-entity.commitment.fulfill', when: 'to mark a bill or other commitment kept' },
      { entry: 'core.work-entity.booking.update', when: 'to mark a booking completed' },
    ],
    note: 'Naming an item from your agenda also needs the read switch for that kind of item.',
  },
  'goal.read': {
    title: 'Read your goals',
    summary: 'Reads your goals, where each one stands, what Recued did on it, and what a goal can use. Only you can use it, in your own chat.',
    needs: [],
  },
  'goal.start': {
    title: 'Start a goal',
    summary: 'Starts a goal you asked for in your own chat. You approve each one.',
    needs: [],
    note: 'Recued then works on it by itself. It reads what you let it, and asks before it sends or changes anything. Changing, pausing or ending it stays yours, on its page.',
  },
  'goal.tell': {
    title: 'Tell a goal something',
    summary: 'Passes on to one of your goals what you said in your own chat, so Recued uses it there. You approve each one.',
    needs: [],
    note: 'If you say where the goal may look, or may not, that changes too. Its number, its date and its automations stay yours to change, on its page.',
  },
  'file.search': {
    title: 'Search your files',
    summary: 'Finds files in your connected folders.',
    needs: [{ entry: `${COLLECTION_GRANT_PREFIX}file` }],
  },
  'recipe.run': {
    title: 'Run a recipe',
    summary: 'Runs one of your recipes.',
    needs: [],
    note: 'Each step of the recipe needs its own switch here, unless the recipe is on under Recipes.',
  },
  'recipe.stop': {
    title: 'Stop a recipe',
    summary: 'Stops a recipe run that the same conversation started.',
    needs: [],
  },
  'recipe.stop_allowing': {
    title: 'Stop allowing a recipe',
    summary: 'Ends what your chats, or an AI app, may do with a recipe without asking you. Only your own chat can.',
    needs: [],
  },
  'schedule.run_prompt': { title: 'Schedule an AI request', summary: 'Runs a saved request later in its own conversation.', needs: [{ entry: 'core.schedule.prompt' }] },
  'schedule.list': { title: 'Read scheduled requests', summary: 'Lists saved requests and their timing.', needs: [{ entry: 'core.schedule.prompt' }] },
  'schedule.update': { title: 'Edit a scheduled request', summary: 'Changes the saved request or its timing.', needs: [{ entry: 'core.schedule.prompt' }] },
  'schedule.pause': { title: 'Pause a scheduled request', summary: 'Stops future and queued occurrences. A turn already running can finish.', needs: [{ entry: 'core.schedule.prompt' }] },
  'schedule.resume': { title: 'Resume a scheduled request', summary: 'Starts future occurrences of a paused request.', needs: [{ entry: 'core.schedule.prompt' }] },
  'schedule.remove': { title: 'Remove a scheduled request', summary: 'Removes future and queued occurrences. The conversation and its history remain.', needs: [{ entry: 'core.schedule.prompt' }] },
  'recipe.schedule': {
    title: 'Schedule a recipe',
    summary: 'Sets a recipe to run later or on a timer.',
    needs: [{ entry: 'core.schedule.recipe' }],
    note: 'Only you can schedule, from your own chat. An AI app that connects with a key cannot.',
  },
};

// ────────────────────────────────────────────────────────────────
// The data switches (`data.<collection>`)
// ────────────────────────────────────────────────────────────────

/** Every collection a contract can switch, by name: `READABLE_COLLECTIONS` and the
 *  situation history (`SITUATION_HISTORY_COLLECTIONS`). */
export const COLLECTION_GUIDE: Readonly<Record<string, GrantSwitchText>> = {
  mail: t('Your mail', 'Lets an AI or a recipe read the copy of your mail on your server.'),
  calendar: t('Your calendar', 'Lets an AI or a recipe read your calendar events.'),
  file: t('Your files', 'Lets an AI or a recipe read your stored files, like email attachments and files in your folders.'),
  contact: t('Your contacts', 'Lets an AI or a recipe read your contacts.'),
  task: t('Your tasks', 'Lets an AI or a recipe read your tasks.'),
  note: t('Your notes', 'Lets an AI or a recipe read your notes.'),
  commitment: t('Your commitments', 'Lets an AI or a recipe read your commitments: promises you made, or ones made to you.'),
  project: t('Your projects', 'Lets an AI or a recipe read your projects.'),
  booking: t('Your bookings', 'Lets an AI or a recipe read your bookings.'),
  asset: t('Things you own', 'Lets an AI or a recipe read the things you keep track of, like a car or a device.'),
  form_response: t('Form answers', 'Lets an AI or a recipe read the answers to your forms.'),
  webhook: t('Webhook messages', 'Lets an AI or a recipe read the messages other websites sent to your server.'),
  episode: t('Past episodes', 'Lets an AI see past times you did something: when, where and with whom. It sees them only inside a situation.'),
  occasion: t('Occasions', 'Lets an AI see the things that come back each year, like a birthday dinner. It sees them only inside a situation.'),
};

// ────────────────────────────────────────────────────────────────
// Lookups
// ────────────────────────────────────────────────────────────────

/** The text for one grant entry key, when Recued wrote one: an AI tool
 *  (`primitive.<tool>`), a data switch (`data.<collection>`) or a Recued
 *  operation (`core.*`). Undefined for a pack's own operation, a recipe or a topic,
 *  which carry their authors' own descriptions. */
export const grantSwitchText = (entryKey: string): GrantSwitchText | undefined => {
  if (entryKey.startsWith(PRIMITIVE_GRANT_PREFIX)) {
    return (TIER1_TOOL_GUIDE as Readonly<Record<string, Tier1ToolGuide>>)[
      entryKey.slice(PRIMITIVE_GRANT_PREFIX.length)
    ];
  }
  if (entryKey.startsWith(COLLECTION_GRANT_PREFIX)) {
    return COLLECTION_GUIDE[entryKey.slice(COLLECTION_GRANT_PREFIX.length)];
  }
  return Object.prototype.hasOwnProperty.call(KERNEL_OP_GUIDE, entryKey)
    ? KERNEL_OP_GUIDE[entryKey]
    : undefined;
};

/** The AI tools that check `entryKey` before they act, with when they need it. The
 *  reverse of `TIER1_TOOL_GUIDE[...].needs`, so switching a need off can say which
 *  tool stops working. */
export const toolsNeedingSwitch = (
  entryKey: string,
): ReadonlyArray<{ readonly tool: Tier1ToolName; readonly when?: string }> => {
  const out: Array<{ tool: Tier1ToolName; when?: string }> = [];
  for (const [tool, guide] of Object.entries(TIER1_TOOL_GUIDE) as Array<[Tier1ToolName, Tier1ToolGuide]>) {
    for (const need of guide.needs) {
      if (need.entry !== entryKey) continue;
      out.push(need.when === undefined ? { tool } : { tool, when: need.when });
    }
  }
  return out;
};
