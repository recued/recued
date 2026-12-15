/** D-318 step 4, part 2 — the owner's own lines of an email request (§4.4, ruling 5).
 *
 *  What reaches the model as the owner's words is what they typed: the quoted history, a signature after `-- `, and a
 *  mail app's footer (*"Sent from my iPhone"*) are left out. That also keeps the owner's phone number and address out
 *  of what the model is sent. The whole email stays in the chat mailbox, readable.
 *
 *  The reader itself is `mailOwnLines` in `@recued/notification`, which the answers to an emailed ask read with too
 *  (2026-12-05): one reader of what a person typed, so an answer from a phone reads as the chat reads it.
 *
 *  Spec: D-318 §4.4, §8 step 4. */
export { mailOwnLines as mailChatOwnLines, type MailOwnLines as MailChatOwnLines } from '@recued/notification';
