# Changelog

All notable changes to the public Recued source distribution will be recorded here.

Versions are calendar-based (`yy.m.d`, US Pacific) and name the day the source
checkpoint was cut. One entry per published export; the machine-readable
provenance for each — source commit, tree, payload digest, and what was omitted
— lives in `.recued-public-export.json`.

## 27.1.1 — 2027-01-01

337 commits since 26.12.28.

Your goals get more to work with: they read what their automations found, count emails, find a pack
that could help, and can start when an email comes in. An email can also start the next step of an
automation, and one form sets up answers such as "Approved" by email. Chat asks you once for
everything that a message changes. If you sell with Recued, a paid order can give access by itself,
a full refund can end it, and payments through Paddle count as paid. Contacts from HubSpot and
records from Zoho CRM reach Recued for the first time, and long lists are read to their end. Many
packs are repaired, because services had withdrawn or moved what the packs ask for, or will do so in
2027. Passwords and keys no longer stay readable in what Recued keeps. After an update, Recued now
shows you what there is to do, and only what concerns you.

### Before you update

- **Recued asks you twice this time.** Your Recued reads the new year in "27.1.1" as a major
  version. It installs like every other update: after "Confirm update", also press "Update anyway
  (major)". In the terminal, run `recued update apply --force`.
- **Update Recued first, then your packs.** 38 packs need this version, and an older Recued refuses
  them. With the new Quote Pipeline, for example, it would stop your quote sign-offs. Among the
  others are the packs for Shopify, Xero, Zoho CRM, dbt Cloud, Deel and Help Scout, the seller packs
  for passes and refunds, and Marketing & Audience Growth. After the update, Recued offers you the
  new versions of your packs and recipes. Many of the repairs below come with them.
- **Copy passwords and keys that you can only find in Recued.** Some pack actions answer with a
  password, a key or a token, and Recued kept these readable in chats and in the history of your
  runs. The new version removes them from old runs, and in chats it hides every one that is more
  than a day old. If you have saved one nowhere else, copy it before you update. Afterwards it is
  too late.
- **A goal now reads what its automations found.** That can come from places where the goal itself
  may not look, such as a mailbox that you did not tick for it. If the AI that works on a goal
  should not read an automation's results, take that automation out of the goal before you update.
- **If you use HubSpot, update before 16 February 2027.** On that day HubSpot switches off the
  address with which older versions renew the sign-in. An older Recued then loses its connection to
  HubSpot.
- **Look at recipes that wait for new or changed HubSpot contacts.** HubSpot's contacts never
  reached Recued, so these recipes never started. From this version on they do, and some may write
  to people or change data. Switch off what you don't want before you update. Contacts that are
  already in HubSpot start nothing until they change.

Afterwards, **Settings → Updates** shows what else to look at, where it concerns what you have set
up.

### Added

- **After an update, Recued shows what there is to do.** You get one message, and a list at the top
  of **Settings → Updates** with only the points that concern what you have set up. Each point says
  what to do and why, names your own recipes, connections or goals, and opens the page where you do
  it. You tick it off when it is done. If you skip versions, you get their points too.
- **A goal works with what its automations find.** A goal, an outcome that Recued works toward, knew
  that its automations had run, but not what they found. Now it reads the results at its next turn.
  Under "Work on what these find" you can tick an automation: when it finds something new, the goal
  starts to work, at most once an hour. The ticks are off until you set them.
- **Tell a goal in Chat where it may look.** Say "look in my mail and my files", and after your yes
  the goal reads those two and nothing else. Later you can open another place, or close one, in the
  same way. Until now Recued passed on your words and opened nothing. If you name no place, a new
  goal reads what its number and its automations use, and your mail. If it has neither, it reads
  everything that Chat may read, except the web. The approval says what it reads and what not. The
  goals you have keep their ticks.
- **A goal can count sales and emails.** A sales goal can count in money, with the new recipe "Sales
  from quotes won in a period". When you start a goal again, for example for a new year, it asks
  whether its number goes on from the old first day or starts anew. With "Recued counts emails", a
  goal counts, for example, how many quotes were answered with a yes, or adds up their amounts, from
  a day you set. An email that comes in can also start the goal's work, and the goal has then
  already read it. This works with the kinds of email that you teach Recued to read in **Data → Mail
  facts**.
- **Recued finds a pack by what it does.** When you said what you want, goals and Chat looked for a
  pack by names and tags alone. "Warn me before our supplier contracts renew by themselves" found
  none, because no pack has those words. In such a case the AI now reads one line about each pack
  that brings automations, and names up to two that could do it, in whatever language you write. The
  marketplace does not see what you asked for. A goal first uses what you have. If it needs a new
  pack, it leaves you a task that opens the pack's page, and goes on once you have added it. The
  suggestion can be wrong, so read what the pack does before you add it.
- **An approval names prices that nobody set.** When a customer asks for a price that is written
  nowhere, an AI can make one up. Now the goal leaves you a task to decide it, and writes the email
  once you have. If its email still holds an amount that the AI read nowhere, the approval says so
  right above the email: "Amount to check: $2,300." Nothing is refused, and the yes stays yours. A
  promise without a number, such as a date, is not checked.
- **An email can start the next step of an automation.** In "View flow", "+ Add a step" has a new
  choice, "An email is read". You choose the kind of email, the value that counts, such as a yes,
  and what comes next: another automation, a notification or a reminder. When you make a template
  from an example email, you can now also click a number in its subject. Work that an email started
  no longer stays under "Needs you" after it went through.
- **One form sets up a one-word answer by email.** You ask somebody to reply with one word, such as
  "Approved" or "Rejected", and choose what each answer starts. The page "Get a one-word answer by
  email", under **Automation → Add automation**, sets up the rest, and no AI is needed. The word
  counts only when it is all that the person wrote, apart from a greeting, their name or a signature
  that you have seen. When an answer is unclear, Recued shows it to you and asks what it means.
  Nothing starts until you choose.
- **A file that arrives can start the recipe that asks for it.** "Import a bank statement", "Import
  expenses" and other recipes ask for a file, and you had to pick it each time. Under **Automation →
  Triggers → Add trigger** you can now choose "A file that arrives": in a connected folder, by email
  or in a messenger. When a recipe does not take a file, Recued tells you which one, and the
  automation stays on. Before, Recued said nothing, and one such file could switch the automation
  off.
- **A paid order can give access by itself.** For each sale you had to start a recipe and copy the
  order into it. Now a payment through Stripe, Paddle or Lemon Squeezy can start it: "Issue a
  time-boxed pass for a paid order" for a one-time pass, and "Issue access for a paid order" for the
  first period of a subscription. Nothing starts until you switch the recipe on. It asks you first,
  until you allow it in advance, and it tells you why when it can't serve an order. The new recipe
  "Remind me about paid orders that wait" tells you once a day what is still open. A recipe that
  needs a mailbox can no longer be switched on without one.
- **A form can start an order, and a recipe makes the offer.** "Automate this form" now lists the
  recipes that open an order for a pass or a plan, for Stripe, Paddle and Lemon Squeezy. It also
  lists other templates that came in a pack, which it never did. The new recipe "Create an offer"
  makes a draft of what you sell, and you press "Activate". An offer with a repeating price, which
  Recued used to refuse, can now be made too.
- **Send any buyer a new access link.** "Message customer" and "Reissue token" now also work for
  buyers who came through a payment provider, and not only for customers that you added by hand. A
  link lasts 24 hours instead of one. The customer's page says when Recued emailed them a link.
- **A full refund or a dispute ends a one-time pass.** Buyers who got their money back kept the
  access until its time was up. Now the three "Revoke Access" packs, for Stripe, Paddle and Lemon
  Squeezy, end the access that the order paid for. They ask you first, until you allow it in
  advance. If another paid pass may still be running, the access stays on and you get a message.
  Refunds of bank payments through Stripe no longer fail.
- **Recued copies your records from Zoho CRM.** Recued keeps a copy of your CRM's records for your
  recipes, but never got any from Zoho. Now it does, and recipes for any CRM can read them, though
  not change them. A deal in a closing stage that you renamed counts as open, unless the new name
  says won or lost. This was checked against Zoho's documentation, not yet with a real account.
- **A recipe can import a list of any length.** This is for recipes that you write yourself and for
  apps. None of our packs uses it yet. The import reads a service's list part by part to its end,
  and goes on after a limit, a failure or a restart. Then it shows how many records are new, changed
  or can't be saved, and asks you once before it saves. The recipe's page shows how far it is. A
  step that reads a list can also take it in parts, with `from` and `pages`. Importing a large file
  into Records no longer holds up everything else.
- **Marketing & Audience Growth finds companies for a campaign.** On a campaign's new Companies page
  you choose an industry, a place, a size or a technology, and see the exact search and a warning
  about its cost. It runs through your Apollo connection, and only when you start it. Each company
  comes with its sources, their dates and the reasons why it fits, and you can look for similar
  ones. In Setup, Recued suggests two audiences from a description or from one public page, without
  an AI call. In Review you see what each search found, by source.
- **Share one campaign with an app.** You can let an app such as Marketing Desk read a campaign's
  daily review, and let it keep or dismiss finds if you want. You allow this for each campaign and
  each contract; a contract holds the permissions of one key. You can change or remove it at any
  time. A list of companies that you saved is shared only if you agree to that separately. The pack
  has four new recipes for this, such as "Read the shared audience review".
- **Forms that Recued fills in your browser are checked.** Through the Browser Bridge, Recued can
  compare a form with what you asked for before it saves, or stop at the draft so that you can look
  at it. After saving, it can open the record again and check what was kept. It can also check that
  it is on the right page and record before it clicks. Chat stops before it goes through the same
  clicks a third time. Some of this needs Browser Bridge 0.0.20, which comes to the Chrome Web Store
  some days after this release. An older Bridge keeps working as it does now.
- **Long lists on web pages are read to the end, with fewer AI calls.** Through the Browser Bridge,
  Recued can follow a list from page to page by itself, check that its filter and order stay the
  same, and go on after a break where it stopped. It can open each entry for its details. Before it
  counts, calculates or compares, it checks dates, amounts, options and units. An empty result
  counts only if it belongs to the search you asked for.
- **Zendesk and Shopify can give Recued new keys by themselves.** Each has a form for the account's
  address, a client ID and a secret, and Recued then asks for a new key before the old one ends. New
  Shopify apps only get keys that last a day, and Zendesk ends its pasted tokens in spring 2027. You
  can still paste a key, and what is connected goes on until its key ends.
- **Pictures and files go into Buffer posts.** The new pack "Pictures and Files for Posts - Buffer"
  has the recipes "Upload a file to Buffer" and "Create a Buffer post with a picture or file". From
  14 April 2027 Buffer takes only such uploads, and no longer the web address of a picture, a video
  or a document. "Create a Buffer scheduled post" and "Create a Buffer idea intake" take uploads
  now.
- **The monthly receipts packet lists Paddle payments and refunds.** "Collect Receipts — Monthly
  Packet" reads them from Paddle's emails, without AI.
- **Search a Weaviate collection without GraphQL.** The new recipe for this is "Search a Weaviate
  collection".
- **An approval shows you what it hides.** Approvals cover passwords and keys. "Show hidden values"
  now shows them to you, also for what an AI does in Recued itself. The secret part of a Slack,
  Discord or Telegram webhook address is now covered too.
- **You hear when a run that you approved in advance did not do its job.** The message says what
  happened. When nobody can tell how a run ended, its automation is off, and you can switch it on
  again. The page of such a run now follows it by itself; it kept saying "Approved, not run yet"
  until you pressed Refresh. You can also approve a schedule's next run on the day it is due, which
  did not work before.

### Changed

- **Chat asks once for everything that a message changes.** Ask for a task, a note and an event in
  one message, and you get one approval with a Yes and a No on each line. Before, each change waited
  for your answer to the one before it. On a phone, the approval fills the screen. In a messenger,
  in an email and on the Approvals page you choose "Yes to all", "No to all" or "One by one". To be
  asked for each change as before, set `RECUED_CHAT_ONE_CARD=0` for your server.
- **Actions have names in plain words.** About four in ten pack actions that change something had
  only a technical name. An approval said "invoice.void", and now it says "Void invoice · QuickBooks
  Accounting". The history of a run says in words what each call did, and permission tests use the
  same names as the switches. A question says "permanently removes data" only when the action
  deletes something.
- **What is there when you connect a service starts no recipe.** When you connect a CRM or an
  address book, such as Google or Microsoft Contacts, the records that are already there come in
  quietly. Recipes start for what is new or changes after that. If a recipe should also work on the
  older records, run it for them yourself.
- **A goal asks before it names somebody on the web.** This holds for people it read about, for
  example in your mail. A goal's question about an email also says who found the address, and its
  suggestions say which of your automations they would get in the way of. A question that can be
  about any email no longer names a goal.
- **More room at Reception, and a reason when somebody can't get in.** Reception holds the pages
  that your customers and visitors open. A customer with several offers or files is no longer
  stopped, and a booking link takes 1,000 visits a day. A customer who reaches a limit reads when to
  come back, and a visitor who can't get in reads why.
- **Behind a proxy, each visitor is counted on their own.** With Caddy, nginx, Tailscale or a tunnel
  in front of Recued, all visitors shared the limits of one: of 20 customers who each approved an
  offer within an hour, 2 could. Now Recued uses the visitor's address that the proxy passes on, if
  the proxy is on the same computer or in your own network. If it is elsewhere, or is Cloudflare,
  name it in the new setting `network.trusted_proxies`. This is for limits, blocking and the access
  log, and gives nobody more rights. A program on your computer that Reception opens also learns who
  visits.
- **Packs follow the changes that their services make.** dbt Cloud is reached at your account's own
  address; enter it before 20 April 2027. Help Scout and incident.io are asked in version 3, and
  Shopify in version 2026-10. The packs for Aiven, Apollo, Ashby, Close, Contentful, Personio,
  Plaid, Procore and Pulumi changed in smaller ways. Aiven's event logs are now read without asking
  you each time. Lemon Squeezy is closing, and its packs and our guide say so.
- **Our packs search the web last, and link the pages they used.** They take a fact from your own
  records first, then from a page that you picked, then from an official source. "Company News
  Monitor" and "News Icebreaker" could take news about another firm for your customer's. Now a
  headline counts only if it names the customer's firm. "Web Watch & Research" is now "Web Watch"
  and reads only the pages that you name. "Company news brief" and "Answer with sources" are offered
  on their own, and stay where you have them.

### Fixed

- **HubSpot's contacts reach Recued.** Recued asked HubSpot for changed contacts by a field that
  HubSpot leaves empty, so none ever came in, and no recipe heard of one. An account with more than
  10,000 records of a kind now comes in whole. The preview for merging two HubSpot contacts now says
  what HubSpot does: the first contact's values stay, and the other's fill the gaps.
- **CRMs and address books are read to their end.** The copy of your Salesforce records could stop
  after 200 of them, and long lists in Pipedrive, Google Contacts and Microsoft Contacts were read
  only in part. A recipe for any CRM got a single Pipedrive record with every field empty, and still
  succeeded. When you remove a connection together with its data, what came from a pack's CRM now
  goes too.
- **Recipes that read a HubSpot deal see its newest activities.** HubSpot lists the oldest first,
  and 23 recipes read only the first 100 notes, calls, emails, meetings and tasks. Now they read up
  to 1,000 and begin with the newest. They also read the text in place of a short preview, so an AI
  gets more of a deal than before. HubSpot gives out the text of emails only with a permission of
  its own, and the recipes now say how many emails were kept back.
- **Daily recipes run once a day.** 98 recipes that send a daily message could send it twice each
  morning, and not at all when your computer slept through those hours. Now they run once, and later
  the same day if they missed their time. "Today" does so too. In a recipe of your own, set
  `once_a_day: true` on the step that watches the time. "Convert Videos via FFmpeg" and "Summarize
  with Local Ollama" repeated the same work every few minutes. They have no timer any more and run
  when you start them.
- **Passwords and keys no longer stay readable in what Recued keeps.** 217 pack actions answer with
  a password, a key, a token or a signing secret. It stayed readable in the history of runs, in
  finished approvals and in chats. Now Recued hides it there, and the next steps of a recipe still
  get the real value. In a chat, and for an AI app, a new one can be read for a day, and Chat says
  what became of one that it hides.
- **"Not approved" is no longer read as "Approved".** A template that reads an answer from words
  took the first words on its list that were in the email. So a refusal could count as a yes, and
  start what you had set up for a yes. Recued now also reads only what the person wrote, not the
  question that they quote. "Read past mail" puts right what was read wrongly before.
- **A customer's order or invoice is no longer taken for your own.** A shop's "New order" email, or
  the copy of an invoice that your accounting app sends you, was read as something that you had
  bought or had to pay.
- **A task that you finish in its app is finished in Recued.** Finished tasks from HubSpot, Linear,
  Microsoft To Do, Todoist, Jira, Salesforce and other apps stayed open in Recued. A due date from
  Microsoft To Do could also be one evening too early, and is now right.
- **"Max rows to show" does what it says.** In 46 recipes the pack's own number won: with 100 you
  still got 20 to 50 rows. In ten more the setting did nothing.
- **An update keeps each pack's account.** If you have two accounts of one service, updating a main
  pack could give its account to all packs that belong to it. This was so since 26.11.9. Now each
  pack keeps its account until you pick another. When you deleted an account and gave its name to an
  account of another service, packs sent their requests there. Now such an account counts as not set
  up.
- **A reached limit is no longer taken for a refused sign-in.** Google, Salesforce and GitHub report
  both in the same way. So Recued told you to connect again, and a schedule stopped at its first
  failure. Now Recued waits for as long as the service says. Imports and the copying of your CRM
  also leave part of a service's daily limit to your other work.
- **Pack actions that a service refused work again.** 109 requests of the Deel packs had been
  refused since they were made, because they named a version that Deel does not take there. Fourteen
  services, among them OpenAI, Plaid, Datadog and Fivetran, had moved 29 requests to another address
  and withdrawn 76. The moved ones work again. So do the RunPod packs, and recipes for Firecrawl,
  monday.com, Buffer, Clerk, Railway and E2B. LaunchDarkly gets changes by instruction in the form
  it asks for. A main pack now also asks for the newer versions of its other packs that its recipes
  need.
- **A new Xero app can connect again.** Xero gives new apps narrower permissions, and refused the
  whole sign-in when a pack asked with an old name. The packs now use the new names, and the
  connections that you have stay as they are. Tax details of employees in New Zealand can be saved
  again: the action now has the KiwiSaver status that Xero asks for.
- **Recued names AI models that still exist.** OpenAI switches off `gpt-4.1-mini`, `gpt-4.1`,
  `gpt-4o` and `gpt-4o-mini` on 14 January 2027, and `whisper-1` on 26 February 2027. Recued now
  suggests `gpt-6-luna` and `gpt-transcribe`. "Groq chat completion brief", "Together AI chat
  completion brief", "OpenRouter chat completion brief" and "Mistral safety and classification
  brief" asked for models that their services no longer offer, and now have current ones. "Submit an
  AssemblyAI transcript job" works again with the settings it comes with.
- **Payments through Stripe and Paddle reach a normal install.** Without a special setting, you
  could not add webhooks from Stripe, Paddle or Slack at all. Now Recued checks their time against
  your server's own clock. Keep that clock right, because Paddle allows only five seconds. Recued
  also refused every real payment through Paddle, for a pass or a plan: the order stayed "awaiting
  payment", and the buyer got no access. A renewal was refused where the price includes tax. Once
  you update the seller packs for Paddle, such a payment counts as paid, and Recued can set up
  Paddle's payment notices by itself.
- **Buyers of a subscription are emailed their access link.** Recued sent them nothing, and the
  order still closed as complete. Now the recipe that gives access emails the link, from the address
  that you choose under "Sender for customer emails" in **Settings → Seller**. If it can't be sent,
  the order stays open and the run shows you the link. "Reconcile missed subscription grants" also
  finds buyers whose payment notice never came, and emails them their link. Emails about payments
  and passes keep their line breaks when you change the text.
- **A buyer who cancels keeps what they paid for, and can come back.** At Lemon Squeezy, a buyer who
  cancels now keeps access until the paid period ends. A buyer who cancelled at Paddle or Lemon
  Squeezy and subscribed again paid and got nothing, and now gets access. When somebody buys a
  one-time pass again, its time is added to what is left of the first.
- **"Read only" holds for your customers too.** A pack that you share with customers gave them all
  its recipes for AIs, whatever access level you had picked. At "Read only" they also saw recipes
  that change something, and starting one asked you first. Now they get only what the level covers.
  A pack also remembers the level that you picked.
- **A calendar that you remove loses its sign-in.** Recued said that it forgets the sign-in, and for
  a Google or Microsoft calendar it kept it. Now it goes with the calendar, and so does what earlier
  removals left behind. A mailbox that uses the same sign-in keeps it.
- **Stopping a run leaves its automation on.** Recued also says whether what the run was doing went
  through. A schedule that reaches its daily limit of AI calls stays on too. But a run that fails
  after your yes now counts like any other failed run, so an automation that keeps failing is
  stopped and you are told.
- **A run that failed leaves nothing for the next one.** Some recipes keep a note for their next
  run, such as how far they got. Since June 2026 Recued kept it after a failed run too, so the next
  run could pass over work that was never done. "Home Assistant camera check" now checks a movement
  again when its check or alert failed, and "Morning weather brief" reports the new place after you
  change it.
- **A goal finds what lies in your files.** A goal that may read your files could be told that a
  file is not there, and then asked you to send a list that lay in them. Now it searches all of them
  and opens what it finds.
- **A goal leaves the task that it speaks of.** A goal's last words could say that it had left you a
  task when there was none. Recued now points this out to its AI once, which then leaves the task or
  none.
- **The history keeps every run that an event or a person started.** When your server has nothing to
  do, it deletes the records of repeated runs. It deleted some of these runs as well: of three
  orders paid within five minutes, only the first one's run stayed. Now it merges only the repeats
  of a timer or a schedule.
- **Closing the window stops a server that you started by hand.** It went on at full load for more
  than a minute, and then ended with an error. Now it ends within a second, as with Ctrl+C. A server
  that you started with `nohup` goes on.
- **A chat's running note is written by the chat's own model.** Recued keeps a short note of a long
  chat. Another of your AI models could write it, so the provider of that model got to see what was
  in the chat, with names and addresses hidden.
- **Chat has some smaller repairs.** Chat can move a calendar event with either of its two IDs.
  After an approval, it goes on in the time zone of your message. It no longer says that a running
  automation is switched off. When an answer reaches the model's length limit, Recued no longer
  advises you to switch off the model's thinking.
- **The second recording of a weekly meeting makes its tasks too.** Until now only the first one
  did.
- **Names of departments stay readable when names are hidden from an AI.** "Contracts", "Quotes",
  "Renewals" and others were hidden like the names of people.
- **A booking change from a page that was open too long shows the times again.** The visitor can
  then choose a time.

### Removed

- **Some actions and recipes are gone, mostly because their services withdrew them.** The packs
  "Flink - Aiven" and "Teams, Access Tokens, and API Keys - E2B" are no longer offered. Nor are the
  recipes "Create a Bitbucket issue intake", "Xero expense claim directory", "Aiven Flink
  application inventory", "Aiven Flink job inventory", "Together AI image generation brief",
  "Together AI RAG relevance brief", "Coder AI task inventory" and "E2B team inventory". Bitbucket's
  issues, Xero's classic expense claims and receipts, LaunchDarkly's users, five Datadog actions and
  three Vercel actions that answered with a login are no longer in their packs. A pack that you have
  installed stays until you delete it, and its page now says that it left the marketplace. A recipe
  that uses an action that is gone names the step and says what to do.
- **"Real Estate Law Compliance Scan" is no longer offered.** It took laws, dates and duties out of
  web search results. Delete it if you have it.

## 26.12.28 — 2026-12-28

171 commits since 26.12.26.

Approvals now follow one rule: a plain yes counts at the first click, and an answer that allows more
asks you to confirm. When "Close the day" asks in the evening what you did, you can simply type your
answer. You choose a pace for each of your pursuits, the things you are working toward. An
automation's page tells you where another automation gets in its way. In the pack "Marketing &
Audience Growth", each campaign chooses what it looks for and keeps track of your replies. The new
pack "GitHub Conversations" brings issues, Discussions and releases of your GitHub project into a
private review. Many fixes concern approvals, goals and the evening question.

### Before you update

- **Some answers to approvals now need a second step.** A plain yes or no for this one time counts
  at the first click. Recued asks you to confirm an answer that allows more than this one time, such
  as "Always allow". It also asks before something that cannot be undone, and before a change to
  account settings or access. Until you confirm, your answer does not count. This is so in the app,
  Slack, Telegram and Discord. In Teams, a number answers only a plain yes or no. Type any other
  answer word for word, such as "Always allow on youtube.com". On the Approvals page, a plain
  Approve used to ask again. Now the first click counts, so read before you click. The Bridge's own
  window gets the same rule with Browser Bridge 0.0.19, which follows in the Chrome Web Store.
- **Look for passwords and keys in old approval messages and in your server's log.** Until now, an
  approval could show a password or a key in full. This happened in three cases: one approval for
  several actions, an action that sets a secret at a service such as Vercel, Netlify or GitHub, and
  an address with a password in it. If approvals come to you in a chat app or by email, such
  messages are still there. Delete them, and replace the key if other people can read them. If you
  ever corrected a password or a key in an approval before you said yes, it also stands in your
  server's log. Delete the old logs, or change the password.
- **Look again at a contract that Logs told you to change.** When you said no to something an app
  asked for, such as an email, Logs blamed the app's contract and told you to change it. Your no was
  the only reason. If you changed a contract because of this, open it on the Contracts page and take
  back what you do not want to allow.
- **Check that your sent mail comes in, if an email automation reminds customers.** Before a
  reminder, the automation now reads its last reply to the customer, so it asks only for what is
  still open. If it cannot read that reply, it sends no reminder. Look under Connections → Mail. If
  a mailbox it answers from says "Your sent mail doesn’t come in", press "Bring in sent mail".
  Reminders for invoices and rent work as before.
- **Look for customers who got no answer.** This concerns you if an AI automation sends replies by
  itself after a wait ("Notify first", part of "Hands-off"). When a customer wrote twice within
  minutes, the first email may never have been answered. Look in the automation's log for
  "Withdrawn: the customer wrote again", and answer by hand where something is missing. Now one
  reply answers both emails.
- **Update Recued before the pack "Marketing & Audience Growth".** Version 4 of the pack, which
  Recued offers you, needs Recued 26.12.28. So does the new pack "GitHub Conversations". Your saved
  work stays, but version 4 pauses the scheduled checks. Review and save Setup for each campaign,
  then restart the schedules you want to keep. If you used AI sorting, also review the titles of
  links that you added and then kept or refused. Earlier versions could send those titles to the AI
  model that sorts. Check that none was private.
- **Check your files if you use two virus scans.** With both the ClamAV and the Windows Defender
  scan on, the last one to finish decided. A file that one of them had flagged may have been shown
  as clean, and could be downloaded, sent and used. Look through the runs of both scans since
  version 26.12.26 for a flagged file. Now a flag stays until the scan that set it says otherwise.

### Added

- **See where one automation gets in another's way.** Two automations can set the same field of the
  same record, and the last one to finish decides. The automation's page now says so at the step,
  names the other automation and links to it. You see the same line before a change that would cause
  this, such as a new schedule. An AI automation takes each new email first, and your other
  automations on that mailbox do not start for it. That is not new, but now both pages say it. All
  this only informs you. Recued changes nothing by itself.
- **Just type your answer to "Close the day".** This is the evening question about what you did that
  day. Until now, only a reply that quotes the message counted. Now you can simply type "walked 30
  min" or "no, work was crazy" until five in the morning. This works in the app, in a private
  Telegram chat and in a Slack direct message. In a group, in a channel and on Discord, reply to the
  message as before.
- **Choose a pace for each pursuit.** Each pursuit now asks "How would you like to go about it?".
  "Slowly" brings it up every other week, "Steadily" every week, and "As much as possible" every day
  there is room for it. You can change this in the form, in Chat or from an AI app. New pursuits
  start at "Steadily", and the ones you have go on as before. When three evenings in a row asked
  about a pursuit and nothing was done, the next one asks once whether it should come up less often.
- **Choose which files an app may upload to a site.** When an app wants to put a file of yours into
  a website, you can allow it for this job, for one folder, or for all files the app can read. A
  permission you gave for a site before covers only actions in the browser. Recued asks about
  uploads separately.
- **Examples for your first goal.** A goal is a result that Recued works toward with your
  automations. Until you have one, "Goals" at the top of Automation shows three examples, such as
  getting paid by a date. Choose one, and a new chat opens with the sentence ready. You can change
  it, and nothing is sent until you send it.
- **Release notes where an update is offered.** The Updates page, the notice of a new release and
  `recued update` now link to the release notes, so you can read "Before you update" first. The link
  starts with this version.
- **GitHub Conversations, a new pack.** It brings issues, Discussions and releases of your GitHub
  project into a private review in Recued. You see who wrote, open the thread and note what you
  promised, and Recued reminds you. Edits and bots do not ask for your attention. Nor do your own
  updates, once you have saved your GitHub usernames in the review. GitHub sends the activity
  through a webhook that you add there yourself, so your server needs a public address. The pack's
  recipe is "Track GitHub conversations".
- **Each campaign chooses what it looks for.** A campaign of "Marketing & Audience Growth" looks for
  public conversations, and you review its finds each day. For GitHub issues you can now set the
  age, activity, state, number of replies, author, phrases and language. A campaign can also look in
  public GitHub Discussions. Before you save, Setup shows where the campaign looks, what your
  filters do, and what GitHub and your AI model get to see. These choices give no permission to
  reply. A campaign you do not change keeps looking for the same things.
- **Finds are sorted before any AI reads them.** Your filters and wishes sort what a campaign finds
  first. A review by an AI is optional, and a find without one says so. The new recipe "Check a
  GitHub issue and its comments" reads the recent public replies to an issue. A private draft of
  your answer can use them too. Recued checks your permission before every public request.
- **Say why you pass over a find.** In a campaign's daily review you can choose one of five reasons:
  the question is already answered, it is not your audience, it is commercial, you have nothing
  useful to add, or you do not know the subject. You can undo your choice. When your decisions
  repeat, Recued offers a change to the search and shows you a preview first.
- **Keep track of your replies in a campaign.** Record how you used a reply and which posts got a
  relevant answer. You do not need to connect a GitHub account for this. You can plan one private
  follow-up for a conversation, and the daily review shows how many are due. "History" shows which
  formats got relevant replies in a channel over the last 7 and 30 days. You can also enter the
  numbers of a public post and compare it with earlier posts from the same publisher.
- **Questions that keep coming up become ideas.** A campaign's daily review can show up to three
  problems that people raise in separate public places, with ideas for a tutorial. You can save the
  exact words they used. From a verified idea you get a plan for a short post and for a 30-second
  video.
- **Try a sample campaign on recued.com.** The page of "Marketing & Audience Growth" has a "Try it"
  with a sample campaign. If you choose a pack or a recipe on recued.com, app.recued.com keeps your
  choice while you set up Recued and pair your browser.
- **Staff apps for a shop, on your server's own address.** This is for people who use the shop apps
  of the separate repository recued/recued-workshop. Your server can open a paired staff app under
  the HTTPS name it already has. It is off until you turn it on. The shop apps that use it follow
  after this release.

### Changed

- **Approvals stay in place while you read.** The list behind the bell keeps its place while it is
  open. It used to jump to the top. Two quick clicks now count as one, so a double click cannot
  answer the next approval as well. An approval with nothing to list no longer shows an empty box.
  Two more changes come to the Bridge's own window with Browser Bridge 0.0.19, which follows in the
  Chrome Web Store. A reason you have started to type stays when another approval comes or goes, and
  an approval without buttons says how to get them.
- **Recued checks whether a form was sent.** After Recued sends a form in your browser, it looks for
  a sign that the site took it, such as a confirmation message. If it finds none, it does not send
  the form again by itself. It says that it is not sure and asks you to look at the site. The full
  check needs this version and Browser Bridge 0.0.19, which follows in the Chrome Web Store. Chrome
  updates the Bridge by itself. Until then Recued can be unsure more often, so look at the site
  before you send a form again.
- **A saved draft says when its email went out.** A sent draft stayed under "Saved drafts" as if
  nothing had happened, so the same email was easily sent twice. Now its row says "Sent" with the
  time. When you open it, it tells you that sending it again sends another email. The draft stays in
  the list until you delete it. Drafts you sent before this version are not marked.
- **A goal takes up a plain yes or no later.** Each one used to start an AI request, mostly just to
  write your answer on the goal's page. Now your answers wait until the goal works next, at the
  latest the next morning, and its page says when. If you add a note, or say yes to a change in your
  calendar or in one of your apps, the goal goes on at once as before.

### Fixed

- **A run that needs a second approval gets it.** Until now, when a recipe asked twice in one run,
  for example for two emails, the second approval never came. The run stood still and did not tell
  you. Other runs that needed an approval could wait behind it until you restarted the server. Now
  the second approval arrives. After the update, a request that was missing appears by itself.
  Nothing is sent twice.
- **An answer to a replaced approval says that it changed nothing.** Several runs of one recipe can
  share an approval. This happens only if the recipe is set to "Ask me at each step" and the runs
  reach the same step within about a minute. The newer approval then replaces the older one and asks
  for both, and an answer to the older one changes nothing. Now Recued tells you so and points to
  the newer one. It does this in the app, in Slack, Telegram and Discord, on the page behind an
  email's link, and when you answer by email. The Bridge's own window does this with Browser Bridge
  0.0.19, which follows in the Chrome Web Store.
- **Approvals hide passwords and keys in more places.** The value is now covered when one approval
  is for several actions, when an action sets a secret at a service, and inside an address, as in
  `postgres://shop:•••@db.example.org`. What is checked and sent is still the real value. A value
  that you correct in an approval no longer stands in the server's log. A password inside a
  sentence, a command or a settings file is still shown, and so is the token in a webhook's address.
  132 settings that only sound like a secret, such as the switch for GitHub's secret scanning, are
  readable again. An approval that is open during the update keeps its old text.
- **Logs and the activity log show the answer you gave.** In Logs, a step you refused now reads
  "Permission was denied", and an approved run says that it was approved. The activity log called
  many a yes "Approval denied", for example "Send it" on an invoice message. New lines are right.
  Lines written before stay as they are.
- **"Close the day" keeps your answers as you meant them.** Before, many were asked about again or
  lost. If the evening asks only one thing, a plain "yes" or "no" is now enough. Something else you
  did, such as "swam 20 min" in place of the walk, is recorded, and so is how it felt. What you said
  first still counts when Recued asks about the rest. "No running for two weeks" no longer stops
  your walks as well. Recued also stops telling you that a number is missing.
- **The evening asks only about its own day.** It could ask every evening about a task that had been
  due days before, and "did everything" ticked that task off. If you answer the morning's message,
  Recued now records what you name and asks nothing else. The rest of the day stays open until the
  evening.
- **A goal notices when nobody answers its email.** Until now it only knew that the email had gone
  out. After five days without an answer, or three if two weeks or less are left, the goal is told
  so and can suggest asking again. Every email still needs your yes. An email that came back
  undelivered no longer counts as one without an answer. The goal also calls an email unanswered
  only while Recued reads that mailbox.
- **A goal promises nothing for after its last day.** On its last evening it could write that it
  would look again on a later day, although it had ended by then. If you give a goal a later day and
  start it again, it now keeps what you told it and what you said no to.
- **A goal sees finished tasks within seconds and rests at night.** A task that a goal gave used to
  count as done only at the next hourly look. A number read at night could make the goal "fall
  behind" and start AI work before morning. Now the morning judges the new day. A payment that is
  still to come also stays on the goal's page.
- **A reminder goes away when the invoice is paid.** If a reminder waits for your yes and you record
  the payment in Invoice Book, Recued takes the reminder back within seconds. This could take up to
  five minutes. It works the same for rent in Rental Book.
- **You can change "Progress" in a pursuit's Edit form again.** In 26.12.26 the server refused the
  change. Also, when you say in a chat that you reached a milestone, it is now closed. Sometimes it
  stayed open, although the chat said that everything was done.
- **Links in Chat and on a goal's page open the right thing.** An AI sometimes lost a letter when it
  copied the id of an email, a file or a source, and the link opened nothing. Recued now corrects
  this before you see it.
- **An email search says when no email has all your words.** Asked "Has my tax refund been paid?",
  Chat could say yes because one email was about tax and another about a refund from a shop. The
  search now says that no single email holds all the words.
- **"View as visitor" shows your page as visitors see it.** At app.recued.com, the preview of a
  Reception page had lost its look and showed a "Leave blank" field that visitors never see. The
  page your visitors open has not changed.
- **"Online now" is right while the page is open.** In Settings → Devices, a Browser Bridge that you
  had removed from Chrome still read "Online now", and one you had just paired read "Offline". The
  list now follows within a second, and so does Settings → Notifications.

## 26.12.26 — 2026-12-26

1,837 commits since 26.12.14.

You can now set goals: say what you want to reach and by when. Recued follows the number, prepares
work toward it if you let it, and asks before anything is sent or changed. Ask Chat to check your
tasks, meetings or promises, and it prepares a private check, once or on a schedule. When you do the
same thing with the same kind of email or file again and again, Recued offers to automate it. An AI
automation can start from a template, and a new view shows how it works and what happened. Recued
can also bring in the MCP servers that your AI apps already use, and open another program on your
computer at a name or a path of your server. Nearly every shipped recipe and pack was corrected, so
take the updates that Recued offers. Approvals, forms and result pages now use plain words, names
instead of IDs, and amounts in their own currency.

### Before you update

- **Update in this order.** First answer the calendar changes that wait for your yes, because they
  may not be valid afterwards, and take out of Gmail's Trash what Recued should keep, because the
  first sync removes those emails and the facts read from them. Then update Recued, and reload it on
  every computer and phone. Packs and recipes come last: press Update on the Packs page and in
  Discover. 64 packs need this release. Start with Body signals, Billable Hours and HubSpot, because
  others build on them. Your own copy of a recipe keeps the old mistakes until you copy the updated
  one again.
- **Update your payment packs the same day.** Until then the packs for Klarna, GoCardless, Adyen,
  Brex, Ramp and Etsy show amounts in cents, and "Subscription Revenue - Chargebee" shows them 100
  times too high. So did the email of "Send approved Stripe payment exception follow-up" to your
  customer.
- **Look at what older recipes saved.** Some sent a value that you had not chosen: look at
  Squarespace products, Heroku dynos, Zoho campaigns, Gmail vacation replies and shared tasks.
  Others read an empty number box as 0: look for it in Zoho CRM deals, BigCommerce and Squarespace
  products and shared tasks. In Expense Ledger, check amounts of zero, exports of more than 200 rows
  and card dates not written like 2026-12-31. Look for what an AI's changes to Federated Projects
  left out.
- **Check the time zone of your server.** It is under Settings → Server → Timezone, often UTC on a
  rented server. Recipes now use it for "today", "this week" and business hours. Check the bookings
  that you approved in Reception's Inbox, and what still waits from your emails: their times may be
  off by the difference to UTC.
- **Run your HubSpot compliance checks again.** Five of them said that all was fine whatever their
  AI had found, and "Document Retention Checker" found every document in order. Update them and look
  at the rules in their settings first. "Insurance Quote Compliance Validator" needs your state's
  approved rates. Remove "Fair Housing Steering Detector", which judged buyers by their surname.
- **Switch on again the schedules that had stopped.** 65 recipes, for Asana, ClickUp, GitHub, Jira,
  Linear, QuickBooks, Trello, Zendesk and others, failed by mistake. After five failures in a row a
  schedule switches itself off and stays off. Update the recipes, then switch each one on again that
  says "Stopped after failures" in Automation.
- **Some workflows will write to people again.** Look at their schedules first. "Send DeepTutor
  assignment or exam" emails your class again. "Overdue invoice chase" now finds overdue invoices in
  Xero. Field Service Day Plan emails the customer when severe weather puts a visit on hold. "Chase
  the missing documents" may remind a client once more.
- **Some things ask once more, and wait for you.** Some automations that start from an email or an
  invite, and those of the Bills, Subscriptions, Bookings and Calendar Invites packs, wait until you
  choose "Always allow" again. For a mailbox connected with IMAP, press "Pin it" under Sender check
  in Connections. If a scheduled email does not arrive, look at Approvals. Your AI apps may ask
  again, because many tools have a new name there.
- **Look through what you allowed for good.** AI apps and customers now get the pack actions that
  are switched on in their contract. Open each contract on the Contracts page and switch off what it
  should not have. "Always" now also covers changes to a pack's records and to calendar events, and
  your yes for "Record your day" also marks bills as paid. An AI that may use only single actions of
  HubSpot, Rental Book or Invoice Book needs their searches too.
- **Check what you made yourself.** Press Validate in the recipe editor for each recipe of your own:
  some are refused now. A script that runs shipped recipes may get an amount as text, such as
  "€1,250.00", and must give the status, stage or amount that a recipe used to choose. If you made
  your own app at HubSpot, Pipedrive, Dropbox or SharePoint, add the permissions that Recued's form
  lists. If a service file passes "--port 7718" as one entry, split it, or `recued` does not start.

### Added

- **Set a goal, with a number and a last day.** Say it in Chat in your own words and language, or
  fill in a goal's page on Automation. You approve the whole goal first: its number, its target, its
  last day, and the automations that serve it. The number is one that Recued can read, your own
  answer to a question on the days you choose, or a yes or no when somebody else has to act. The
  page shows the number over time, where you stand, what waits for your yes and what happened. It
  says at the top when the goal can't be fully reached.
- **Let Recued work toward a goal.** You tick what it may read: email, calendar, contacts, files,
  packs, the web. Between the runs of the goal's automations it looks there, keeps what it prepares
  on the goal's page, leaves you the tasks that only you can do, and asks before anything is sent or
  changed. It can also suggest an automation, or a change to one, and only your yes does it. It
  takes ten AI turns a day unless you choose another number, and three failures in a row pause it.
- **Goals and daily work from invoices, quotes and document requests.** Invoice Book, Quote Pipeline
  and Client Document Intake each have a number that a goal can follow: what is still owed by a
  date, quotes won in a period, and documents still to confirm. Once Quote Pipeline and Client
  Document Intake are updated, Automation suggests goals for them, and Today lists the client work
  that needs a look, such as a quote that expires soon. You choose when to start a goal or send a
  reminder.
- **Ask Chat to check your tasks, once or on a schedule.** Ask for your open tasks, the ones due
  this week, or a few that you pick. Chat asks when the list, the day, the time or the account is
  not clear, and shows a review with the last day and the time zone. Nothing starts before you
  approve it. "Try it" shows the result on your tasks of now. You can change the time, the list or
  the last day in Chat, choose one connected list, and read the review in English, Traditional
  Chinese, Japanese or Spanish. The report is private and stands in Chat and in Today.
- **Checks for meetings, promises, projects and replies.** Chat can also look through the notes of a
  meeting after it ends, show your promises every morning, tell you when a task of a project becomes
  overdue, or prepare a draft when somebody has not answered by a day. The proposal names the
  meeting, and you can choose another one. When you only describe a habit, or ask what an
  instruction means, Chat answers and proposes nothing.
- **Recued offers to automate what you do again and again.** Run the same recipe on three emails or
  three files of one kind, with the same settings, and Recued offers to do it for the next ones.
  When you handled three alike emails the same way in Chat, it prepares the next one, up to five a
  day, and waits for your "Do it" on the email and in Approvals. That uses your AI model. "Make it
  an automation" lets it run by itself.
- **Ready recipes for an email or a file.** "Forward an email", "Save an email's files", "Make a
  task from an email", "Send a file by email" and "Make a task from a file" work from Chat, by hand
  or as an automation. "Save a file to a folder" can take a file that has just arrived, and finds
  empty folders and every folder of a big one; if two folders fit the name, it saves nothing and
  asks which. A virus check before a file is emailed is yours to turn on. An automation that cannot
  save a file, or whose email is gone, tells you and keeps running.
- **View flow shows how an automation works.** Open it on an AI automation, a rule or a scheduled
  prompt. "How it works" shows when it starts, what it checks, what it may do and where it stops.
  "What happened" shows each recorded case and run. "Try it" follows an example and sends nothing.
  You can also change a step there, pause the automation, or add a step that follows it.
- **Start an email automation from a template.** Nine templates cover support, quotes, appointments,
  hiring, tenants, invoice reminders, follow-ups and errands. "Set up email help" guides you through
  one inbox with worked examples. Change a step, try the path, and start with approvals on. Drafts
  and your own templates are kept encrypted on your server, so every paired device has them.
- **Follow the live cases of an AI automation.** A case is one person's matter, from the first email
  to the end. "Live cases" lists the open ones, and Today shows those that need you first. Look up
  why an email got no reply. When a time was already taken, Recued finds two other openings and
  prepares the draft. Appointments keep to the days you chose and to the calendar time you
  protected. A correction can become a rule: compare it with past decisions before you apply it, and
  go back to an earlier version when you want.
- **Payment reminders from Invoice Book, each one approved by you.** Preview a reminder for every
  overdue invoice, or prepare one for a single invoice. Recued checks the balance, the due date and
  the recipient again before you press "Approve and send once". A daily check can watch an invoice
  until it is paid, and a private report can name the clients who are past due.
- **Bring in the MCP servers that your AI apps already use.** Connections, Apps & APIs lists them
  under "MCP servers from your AI apps". Tick the ones you want: Recued checks each, keeps its key
  encrypted and makes a pack of its actions, which your AI apps can then use through Recued. It can
  take the server out of the app's own settings, and put it back later. For an app on another
  computer, choose its settings file there. The command `recued mcp-scan` prints the list.
- **Open another program at a name or a path of your server.** Under Settings → Server → Hostnames,
  each name now opens Recued or another program on the same computer, given by its port. A program
  can also stand at a path under Reception. It is kept apart from Recued, and each path has a limit
  on how many visitors it serves at once.
- **A sign-in code from your email takes one tap.** When an AI app works on a page that asks for a
  code, and the code came by email, Recued's question shows the code and the email it came from.
  "Type it in" enters it. At the top of an app's contract you choose whether it is told to ask you
  first or may use such codes.
- **Say yes to an AI app's recipes before it runs them.** A contract's page asks ahead for the
  recipes that you turn on, with "Always, for this recipe" among the answers. After an update that
  changes such recipes, you get one question for all of them. "Decide now" names a switch that a
  recipe needs and finds off. Turning a recipe off also ends its "Always".
- **See what an AI app did lately.** Its page lists its last changes and lookups, and "Recent
  activity" opens Logs on what that app started.
- **Connect the ChatGPT desktop app.** The Connect tab of its contract has the steps.
- **Find people to talk to with Marketing & Audience Growth.** The new pack looks for public
  questions that fit what you offer: on Hacker News, DEV, Discourse forums and GitHub, in podcasts,
  and in feeds that you name. A daily review lists what it found. AI can sort the finds: answer it
  there, write to them, make something, share what you have, or set aside. It says when a forum does
  not allow AI text. It sends nothing: you take a draft to Mail or WordPress yourself.
- **Campaigns with a weekly target in the same pack.** Keep a private campaign for each website or
  goal, each with its own schedule. Bring in ideas from a Markdown list, check each contribution
  against its destination and your proof, and record what came of it. One Reception form can be
  linked to the results. A person you must not contact stays out of every campaign for the same
  website. You can clear the saved data even after you removed the pack.
- **One question sets up a new pursuit.** Pursuits are the things you are working toward. Right
  after you add one, Recued asks whether you want a small idea in the morning and a short check-in
  in the evening. It shows both times, and you can change them.
- **Ask what is on a day.** Chat and your AI apps now get one answer for a day: events, tasks,
  reminders, occasions, things due back, and the pursuits whose target date it is. The answer also
  says what was looked at and which calendars are up to date.
- **Take back a wrong "Done".** "Undo" stands beside a bill, a booking or a promise that you have
  just closed, and "Reopen" is on its page later. You can also say it in Chat: one yes opens the
  item again and puts right its date, its reminder and the record of your day. An AI app that you
  let mark promises as kept can now ask to open one again.
- **Monthly events, a whole week at once, and an alert for each event.** An event can repeat every
  month and have an alert of its own, in the event form and in Chat. Chat and AI apps can add a
  whole week with one approval, which shows each event's day and time and what else is on then.
  Importing a calendar file brings in its weekly, monthly and yearly events.
- **An IMAP or Outlook mailbox brings in the emails you sent.** Recued can then follow up on them. A
  mailbox that you connected before this version still brings in its inbox alone. Open it under
  Connections → Mail and press "Bring in sent mail".
- **You are told when a file you asked for has arrived.** This holds for the documents of a client
  and for a new version of a file. The first notice after the update names those that still wait for
  your look. The page where people hand files in says whose list it is, who asks and which files it
  takes.
- **Recued says when an expected file is late.** Name the reports or files that should arrive in a
  folder or a mailbox, and by when. Today shows what is missing or different, but only after the
  folder or the mailbox was read in full.
- **One press searches the contents of all your files.** The text shown for each result now starts
  at a whole word.
- **See which guests have an older copy.** For a note or file that you share, compare the guests'
  copies and their attachments with yours, and prepare new links. Taking a link back and replacing
  it are now two separate choices.
- **A webhook can come from your own network.** Home Assistant, a NAS or an iPhone at home can reach
  Recued without a public address. A server set to LAN Only keeps webhooks out until you tick LAN
  for /webhooks under Settings → Server → Exposure, which calls the setting Custom until then.
- **Use one AI account for several models and schedules.** Sign in once to an AI account, for eight
  services, and choose it for each model slot, or take another one. Each model can have its own
  Thinking setting and daily limit, and the page shows the tokens used today. Before you clear a
  slot or change an account, Recued lists the scheduled prompts that use it. If you clear a slot
  that a schedule chose, its runs fail until you set the slot up again.
- **Choose a record by its name.** Forms offer your projects, clients, tenancies, invoices,
  mailboxes and files, so you no longer type an ID. Two records with the same name say what tells
  them apart, and you can find a name that is not on the first page. New recipes let Chat find
  engagements, service sites, budgets and watched companies by name; update Billable Hours, Field
  Service Day Plan, Ledger book, Fundamentals Watch and Federated Projects to get them.
- **Say more in Chat about your things and projects.** Say that a lent thing came back, put a task,
  a note or a promise under a project, or take it off again.
- **Validate finds the names that read nothing.** A recipe that names a contact or an email directly
  ran to its end with an empty place in it. "Validate" in the recipe editor now lists each such
  place.
- **Compare two runs in Logs.** You see the difference in item counts, skipped steps, early stops
  and AI use.
- **Receipts, claims and repayments in Expense Ledger.** "Match receipts" pairs card charges with
  receipts, and you decide which purchases count. Reserve purchases for a claim, prepare a packet
  with the checked receipts, record what was paid back and see what is still owed to you.
- **Find the hours you have not billed yet.** Invoice Book lists them by client, and you review them
  before you bill. In "Issue an invoice" you tick what goes on it. Version 10 also brings the
  changed recipes for billing and retainers to older installs.
- **Certificate Watch sends you a message.** It comes when a certificate has 30 days left, once more
  in its last week, and when one cannot be read. A website can now be watched by its name, without a
  port or a path. Update the pack, allow its messages, and allow the two new actions of the OpenSSL
  X.509 Pack that comes with it. Register a website again if you had saved it with a path.
- **Merge CSV files by a key.** "Reconcile CSV files by key" in CSV Toolkit turns 2 to 16 files into
  one row for each key, and marks which files had it. It refuses a blank key and repeated rows that
  disagree.
- **OfficeRoutines adds up and selects Excel cells.** The new actions need OfficeRoutines
  0.1.0-rc.21 or later.
- **Connect QuickBooks to a Recued that opens only on your own computer.** It works with your real
  company and with a test company. An invoice can be changed, and can say that nothing is shipped,
  so that its sales tax is that of your own place. The QuickBooks and Xero packs make an invoice
  only once, and a search in Xero can leave out deleted and voided ones.
- **Rental Book writes your own currency.** Say it once with "Set the currency", and the whole pack
  and its rent reminders write £850.00 instead of 850.0000. Its lists name the tenant and the unit,
  and you choose a tenant to record a payment.
- **On Windows, packs run programs installed with npm.** That includes Codex, Pi, ESLint and
  Prettier. A recipe that stopped because one was missing now runs it, so switch off any that you do
  not want to run. A pack also takes a .bat or .cmd file that comes first on the PATH, as your
  terminal does; to keep the .exe, set where the program is on the pack's page.

### Changed

- **Nearly every shipped recipe and pack has an update.** Many read a service's answer in the wrong
  place, so a table was empty or a count was wrong, and nothing said so. Others asked for a box that
  you may leave blank, or showed amounts in cents. Forms, approvals and result pages now use plain
  words. Recued offers the updates on the Packs page and in Discover: press Update. Nineteen packs
  that bring other packs in, such as Solo Command Center, may offer updates that they missed. After
  an update, a schedule that you had allowed for good may ask you once more. A copy that you made of
  a recipe keeps the old mistakes until you copy the updated one again. "Fill Google Docs template
  fields" and "Fill Google Slides template fields" now leave a placeholder in the document when you
  leave its box blank.
- **Some packs need this release, or another pack first.** Some pages now compare your change with
  the newest data before they save it, and that works only when the page and the server come from
  the same release. The new versions of 64 packs, and of 6 recipes that belong to none, need this
  release, among them Email - Gmail, Commerce - Shopify, Rental Book, Invoice Book, Quote Pipeline
  and Client Document Intake: an older Recued says so and changes nothing. Update Body signals
  before Body signals from Apple Health and Body signals from Oura, and Billable Hours before
  Invoice Book, because the second pack writes into the records of the first. Update HubSpot before
  "Solo Business Starter - HubSpot + Stripe" and "Solo Revenue Back Office - HubSpot", which are
  refused until then.
- **Payment packs show each amount in its own currency.** Until you update them, the packs for
  Klarna, GoCardless, Adyen, Brex, Ramp and Etsy show amounts in cents, such as "1000 EUR" for
  €10.00, and the pack "Subscription Revenue - Chargebee" shows them 100 times too high. Update
  "Send approved Stripe payment exception follow-up" before you send another one: its email gave the
  customer an amount that was 100 times too high. Two currencies are never added into one total, and
  an amount whose currency is not known has no sign.
- **HubSpot reports count more deals, in their own currency.** Their totals change once: 25 reports
  count up to 1,000 deals or leads, where they counted the oldest 250, and amounts are in the
  currency of the deal or of your account, no longer always in dollars. To see people's names
  instead of numbers, add the permission `crm.objects.owners.read` to your HubSpot key or app. The
  new recipes stop with a message when the HubSpot pack is older. If you allowed only single HubSpot
  actions, also allow searching deals and contacts. Enter your state's approved rates in "Insurance
  Quote Compliance Validator", which no longer brings sample rates, and the stages of your own
  pipeline in "Stage Requirements Checklist". "Deal Risk Snapshot" now asks an AI when it finds a
  risk; switch AI off in its settings if you don't want that.
- **A thinking AI model may use more tokens.** It may now write up to 16,000 tokens in one call,
  where the limit was 4,000 or 8,000, so that its thinking leaves room for the answer. DeepSeek now
  follows your Thinking setting: Off really stops it, and On makes the model deepseek-chat think,
  which it did not do before. Leave the setting empty to keep DeepSeek's own default.
- **A workflow that you start yourself acts at once.** About 250 descriptions said that it would ask
  you first, and that was not so. They now say what happens. When you run it yourself, it changes or
  sends at once, unless its AI decided the change. When a chat, an AI app or a schedule runs it,
  Recued asks you first. To be asked every time, open the action on its pack's Permissions tab and
  choose Owner, Always.
- **Four workflows write to people again.** "Send DeepTutor assignment or exam" had stopped before
  the first email since August, and emails your class again; around the update it may send one twice
  or skip one. "Overdue invoice chase" never found an overdue invoice in Xero, and now does. Field
  Service Day Plan puts visits on hold in severe weather, which it never did, and then emails the
  customer once; to prevent that, clear the customer email or the sending account of the site.
  "Chase the missing documents" may remind a client once more about a list that you chased before.
- **Emails to your customers read differently.** An automation's email ends with "Written by an AI
  assistant." or "Sent by an AI assistant." where it said "our AI assistant". A line of your own
  stays: set it under Settings on the automation's page. What an AI writes in a shipped workflow
  ends without a name, unless you put one in Business context. Reminders that Recued words itself no
  longer say "we" or "us". Update the packs that write to customers, such as the reply desks, the
  QuickBooks packs, Job Photo Delivery and Client Document Intake. Their emails then leave no gap
  where something is missing, and a reply says that something was done only when your own
  information says so.
- **An AI's email waits for your yes in more cases.** It waits when something in brackets is still
  to fill in, in any language, also where you had allowed it to go by itself. If a scheduled email
  does not arrive, look at Approvals. An AI automation also asks when the text holds letters that
  draw nothing on a screen, and when the sender's address only looks like one you know, such as
  `paypa1.com`. If you do know that sender, open them in Contacts, choose Edit, then Save. When a
  colleague answers an approval email with a question, you are told, and the action waits until they
  answer or you stop it. Before, it was refused when the time ran out. One reply asks less than
  before: the one that only tells a tenant that a repair is passed on. Set the automation to "Ask
  every time" if you want to see each one.
- **Some of your data changes once after the update.** Emails in Gmail's Trash leave Recued at the
  first sync, with the facts read from them, as they were always meant to. An appointment with a
  time that you added in Chat, or that an AI app added, was kept on UTC. The first start moves those
  to your time zone and names them in a notice, so check them. Repeating events on iCloud, Fastmail
  and other CalDAV calendars, such as "the first Monday" or every other week, move to their right
  dates; check plans that you made from the old ones. A contact named after an email address is
  renamed once: "ada.lindqvist" becomes "Ada Lindqvist".
- **What you change on a bill, booking or invite now stays.** For that, update the Bills,
  Subscriptions, Bookings and Calendar Invites packs together with Recued. A bill that you corrected
  or opened again, and an event that you moved or deleted, then stays as you left it when the same
  email or invite comes again. After the update, choose "Always allow" again for the automations of
  these packs. A new value over one that you changed always asks. Subscriptions may also ask to add
  a commitment for a domain, a certificate or a membership that expires.
- **An automation that starts from an email or an invite may ask once more.** It asks when that
  email or invite decides which record is changed, as in the automations that propose tasks and
  commitments or follow up on emails and quotations. Choose "Always allow for this trigger" once,
  and it runs as before. It also asks each time Recued cannot confirm who sent the email. For a
  mailbox connected with IMAP, open it under Connections, then Mail, press "Pin it" under Sender
  check, and send the code that it shows, once. Automations on orders, bills, parcels and bookings
  now start also when the shop's email leaves a detail out, so a few may ask for the first time.
  "Turn new form submissions into queue numbers" in Queue Desk asks once more too.
- **Some automations start, stop or fail in other cases.** A schedule that writes Sunday as 7 now
  also runs on Sundays. An automation that changes something in Shopify, Wave, Linear or Buffer now
  fails, with the app's reason, when the app turns the change down; before, it was shown as done.
  One that saves files tells you about a file it cannot save and keeps running, where it turned
  itself off. An automation can now start a program that you turned on for yourself, such as a virus
  scan; one that had stopped for that reason needs switching on again. "Publish one post to your
  social accounts" posts nothing when Bluesky or Facebook is on without its account. On Windows, a
  recipe that stopped because a program installed with npm was missing now runs it. Automations on
  received files, "Extract tasks from mail" and "Triage inbox" leave alone what you send yourself.
  Approve again a run that you approved before its time, if you set by hand where one of its
  programs is, or, on Windows, if it uses an MCP server that is started by a program's full path.
  One whose text holds a date may ask again too.
- **Recipes follow the time zone of your server.** Check it under Settings → Server → Timezone,
  above all on a rented server, whose clock is often UTC. If none is saved and your browser's clock
  differs, Recued asks once which one to use. "Today", "this week", business hours and a time that
  names no zone are then yours; many recipes counted them in UTC. Something due today is no longer
  overdue. "Pipeline Metrics" for HubSpot now counts the deals that close in the next 7 and 30 days,
  where it counted overdue ones, and a receipts packet that you run again for a month can list bills
  that the first one left out. Meetings, tasks and commitments that Recued proposed from your emails
  before the update may carry a time that was read as UTC, so check those that still wait. In
  "Google Calendar daily agenda digest", UTC now means your own zone; type Etc/UTC to keep UTC.
- **More reminders come, and they come on time.** Reminders for tasks, promises and bookings now
  come for everything with a date, and at 9:00 AM where only a day is set, instead of at midnight.
  Alerts before calendar events come on the minute, so you may get some that were skipped before,
  and an alert saved on an event of Recued's own calendar counts. A birthday from your contacts is
  named in the reminder; tick Private on it under Yours, Occasions to keep it hidden. Change or turn
  off each kind in Settings, Approval & notifications.
- **Some things you allowed for good now change more.** Six recipes that turn a meeting into project
  work, such as "Turn a Cal.com meeting into project work", now also move a task's deadline. "Start
  delivery work from a paid Cal.com booking" and "Assess project impact when a Cal.com meeting
  changes" find work to save again. Your standing yes for "Record your day" now also marks a bill as
  paid and a booking as completed, and takes something you skipped off the day. "Always" for an AI
  app or a person's key now covers a recipe's changes to a pack's records and to calendar events,
  which were refused before. Take a permission back if you want to see each change first.
- **An AI app and a customer get what their contract switches on.** An AI app or a customer's AI now
  gets the pack actions that are switched on in its contract, which it was never offered before. An
  app that you share a pack with also gets the recipes that the pack's author offers to AI, the next
  time you install, update or share that pack. Open each contract on the Contracts page, look
  through Actions and Recipes, and switch off what it should not have. The switches now hold for a
  whole run, also after your yes. A recipe that needs something the contract has off is refused
  before you are asked; the page lists what each recipe needs. Each key may make 600 calls a minute,
  where it had 60; to keep 60, set `mcp.calls_per_minute` to 60 under `[runtime]` in `config.toml`.
- **"Read only" for a pack now also holds for the AI in your own chat.** When you install or update
  a pack at "Read only", the recipes in it that make or change something are turned off for that AI.
  Choose "Read + write" to keep them. A recipe that you switched yourself stays as you set it.
  Removing a pack no longer turns recipes on again for that AI; to turn one off, open the Contracts
  page, then Self (you), Recipes. If you picked single actions of Rental Book or Invoice Book for an
  AI, also let it search your customers, units and invoices, because some recipes now need that.
- **Your AI apps may ask again about things you always allowed.** Many tools have a new name in
  those apps, because some AI services refuse a name with a dot or a slash, and long names are
  shorter now. Allow the tools again in the app. In Codex this is most tools, in Claude Code only
  recipes with a long name. Recued itself now asks before an AI app uses a sign-in code from your
  email, also on sites and for recipes that you always allow. Answer "Always allow codes from …
  here" once to stop that for one sender. A mailbox connected with IMAP needs its Sender check
  pinned first.
- **Signing in to a service now asks for every permission your packs need.** If you made your own
  app at HubSpot, Pipedrive, Dropbox or SharePoint, first add the permissions that Recued's form
  lists to that app. Otherwise the service can refuse the sign-in.
- **Approval messages now show what will be sent.** The question before a recipe runs lists what
  your yes sends. So the recipients and the text of an email also appear in the messages that Recued
  sends you in Telegram, Slack or email. Every approval lists every value that the action sends. A
  value whose name says that it is a password or a key is hidden.
- **Workflows hide people from their AI step.** The step now gets a stand-in for each of your
  contacts, and for every email address and link, also in what a pack or a web page brought. The
  result has the real ones again. A workflow of your own may ask once more for a yes that you gave
  before. Settings → Privacy turns the stand-ins off. Update Meeting Secretary and the Meeting
  Outcomes packs to hide the people of a project by name too. A contact whose whole name is a
  desk's, such as "Support", is now shown by that word; give it a fuller name to keep it hidden.
- **A script or a schedule that runs shipped recipes may need a change.** Once updated, many recipes
  give an amount as text with its currency, such as "€1,250.00", where it was a number, and some
  results keep their table under `rows`. A recipe that used to choose a status, a stage or an amount
  for you is refused until the script or schedule gives it. Fleet Money takes a price in full, such
  as 85.00 instead of cents, and a worker's share in percent, both under new field names. It no
  longer fills in a share of 50% for a new worker.
- **The recipes you wrote yourself are checked more strictly.** Open each in the recipe editor and
  press Validate. A recipe is now refused when it names the vault, or reads your memory without
  `"requires": ["read_memory"]`. A step stops when it gives a task, a reminder or another record a
  field that it does not have. A setting left blank is no longer sent, and no longer empties a
  field; to empty one, write an empty text in the step. This also holds for a saved email draft, and
  the step then names what stayed. An event needs both its start and its end. A link or a guest that
  a step did not find no longer takes the others off a record; to take them all off, write an empty
  list `[]` in the step. An emptied number box and a choice without a default now ask. An amount in
  cents needs the new step for amounts, or a card shows $125,000.00 for $1,250.00. A step that
  prints a plain date, such as a due date, needs `"time_zone": "UTC"`, or it can show the day
  before. An AI step reads a time written out, not as a long number. A filter that names no field
  now tests each item of a plain list. A read of a day ahead leaves out the events that are over by
  then. "Update row" for Smartsheet is refused with a `row_id`, which was never sent: remove it, and
  look again at a standing yes for that action. A message that holds the results of all steps at
  once asks you first when one of them asked an AI, and so do some private changes when an email
  decides which record they change. If a mail template of yours reads an email's text, check that it
  still finds what it should, because Recued now reads emails as they are shown.
- **Two options in one entry of a service file now stop Recued.** If a service file or an app's
  settings pass "--port 7718" as a single entry, `recued` stops with an error, where it ignored the
  entry before. Give each option and each value an entry of its own.
- **The Browser Bridge has a new version, 0.0.18.** Updating Recued does not update the Bridge. Your
  browser does, once the Chrome Web Store has the new version. These need it: a check just before a
  click that the button or link is still the one that was read, long tables read in parts, sign-in
  pages with one box for each digit, waiting reviews that open from the Bridge, and typed recovery
  words that stay covered.
- **The hosted app's new controls need this release.** The app at app.recued.com is new for everyone
  at once. On an older server, what this release adds to it does not work until you update your
  server: goals, View flow, automation templates and "MCP servers from your AI apps" among them. A
  few things that worked before wait for the update too, and the page says so: most changes in
  Yours, saving a Reception page, manual packages under Seller, and a new pack in Kitchen. You can
  still pause, resume and remove your automations.
- **Approvals say what your yes does.** A card says first which fields a change would empty, then
  shows each write, event or email when there are several. One item of a list says as much as a
  single action does: which file, which folder, which people. Codes that no person can read are
  folded. A schedule's approval says in words what runs and when. An edit that empties a box is now
  respected, and the value is not sent.
- **An email that waits for your yes reads as an email.** You see who it goes to, its subject and
  its text with the paragraphs, in the app and in Telegram, Slack and email. An email written in
  HTML shows its words, with the source folded below. The approval says when a text hides something.
- **After your no, an AI is told not to try another way.** Until now it only read that you had said
  no. An AI that was refused a bank transfer could then pay the same bill by card. Now it is told to
  leave the thing itself undone until you say otherwise, to go on with the rest, and to say what is
  not done. It is told the same when nobody answered in time.
- **Approvals, runs and results use plain words.** A run is named by its recipe, a failed run says
  first what went wrong, and what became of an action you approved is told in a sentence. The third
  tab of Approvals is called "Changes made together", a pack has actions everywhere, and the page of
  all runs is always called Logs. Times stand in hours and minutes, without seconds.
- **A result page starts with what came out.** How the recipe works stands closed below it. Each
  list has a heading, dates and amounts are written for people, and web addresses are links. A page
  says when rows or fields are missing, how many, and what to do. An arrow shows where a table goes
  on to the side. Visitors see the same on your public pages.
- **The forms of shipped workflows ask in plain words.** The help under a box says what goes in it,
  a time is picked in a date and time field, and a card says yes or no instead of true or false.
  Messages say "1 message" and "3 messages" instead of "message(s)". Five CRM alerts have new names,
  and watch for the same things as before.
- **Lists show names instead of IDs.** A column of internal IDs is left out; tick "Show codes" under
  a list when a form asks for one. The pages of projects, money and meetings say names and days. So
  do the things you own: a kit's parts are told apart by serial number or place, and you name a date
  or a reading in your own words.
- **Messages from recipes and automations are easier to follow.** They end with the recipe's name
  instead of its ID, so change a filter that looks for the old last line. A link in a Telegram,
  Slack, Discord or WhatsApp message shows no preview card, because drawing one opened the address
  before you had read the message. A result says when a notice could not reach a channel. What a
  recipe sends while the app is closed is shown once when you open it.
- **An AI's answer names its sources in words.** The words open the email or the page. A message in
  Telegram, Slack or email shows no source marks. Headings, lists and tables in an answer are shown
  as such, a link says where it leads, and long record codes are left out.
- **Keys, tokens and private links stay hidden until you press Show.** This holds for connections,
  contracts, recovery words, share links and the links of customers and guests. Keys and recovery
  words are also covered while you type them.
- **Recued asks before it replaces something of yours.** An update asks before it replaces a recipe
  that you changed, a pack asks before its recipe takes the place of your own, and a new connection
  asks before it takes the place of one with the same name. A link that installs a recipe, from the
  marketplace, a message or a web page, now opens the install dialog and installs only when you
  press Install.
- **A contract says at the top what is switched on.** Its tabs are called Actions and Records, where
  they were Ops and Entities, and public forms go by their names. You can search its recipes in a
  window of any width. A recipe that its author keeps from AI can now be turned on for an app. The
  switch of an action that the pack's access leaves out is off and says why.
- **An AI automation tells you more about its work.** You get a notice when it could not start on an
  email or a comment, when its own reply could not be sent, and when a comment that needed an answer
  got none. Its question says why it asks, and names Approvals when more of the kind wait. Its log
  says which email or video a line is about, and calls a draft a draft. A newsletter or a receipt
  with nothing to answer is closed without a reply.
- **Automation shows what starts each thing, and keeps your edits.** Schedules, rules and
  switched-on recipes say what starts them and what their last run did. The controls of a scheduled
  prompt come first. A repeating schedule can move to other days or another time on its own page. A
  pause that someone set later is not undone when you resume.
- **Today and your messages say a thing once.** A birthday comes in one message a day. "Your week"
  no longer repeats a line that has not changed, and "Due today" names only what is due that day. An
  occasion's page shows its schedule, and a change to a reminder stays on the visit that you are
  editing.
- **Today tells you earlier about trips and lent things.** A passport that does not fit a trip is
  named when you save the trip, not in the week you leave, and "Who is travelling?" starts from the
  booking. A thing you lent stands in Today and in your daily message on the day it is due back, and
  stays until you record the return. Chat and the AI apps you allowed to read your things also see
  what services cost and who has a lent one. For a smoke or CO alarm, Recued suggests a monthly
  test.
- **Closing your day records more of what you say.** Your first answer counts too, and something you
  did on another day goes in the record of that day. "Leave it out" takes a thing off the day, also
  one recorded as skipped. Where you now stand goes into the pursuit's Where I am, after your yes.
  Things that are still to come are no longer asked about.
- **Pursuits suggest fewer steps, and size them for you.** A daily pursuit gets a step about every
  fifth day and a weekly one every other week, and more near a target date. Steps grow from what you
  did, come back slowly after a break, and build up to a long race and ease off before it. In the
  last weeks before its date a pursuit goes first, and on the day itself the step is all of it. The
  morning also sees your open tasks and what is already in your calendar. If you don't want a big
  step, clear or move the target date. If a target done in one go counts as a total, set Counts as
  to "A best" on the pursuit's page. That page now starts with your progress and the next milestone.
- **The evening check-in asks about dates and next targets.** It asks again about a milestone whose
  date has gone by, whether a date still stands after two noes in its last weeks, and what comes
  next when you reach a number early. A pursuit that you put aside until a day is left alone until
  then. When your news puts a milestone out of reach, Recued offers a new date and moves it only
  with your yes. A milestone that you call reached ends as reached, and its pursuit goes on. Untick
  Milestone ideas on a pursuit if you want none.
- **Chat keeps a shorter note of a conversation.** Requests that are done and questions that were
  answered leave the note, and so do days that you closed. What was kept before stays. To remove it,
  open the chat in the app, read "Chat's running note" and press "Clear the running note". If you
  told Recued something in "Your day" that should last, tell it to remember it.
- **Long chats fit your model better.** Recued fits what it sends to the room that the model has. A
  long turn in the browser keeps the page it has just read. A file that you send with a message is
  looked up before the AI starts: its name, its type and the email it came with. Calls from AI apps
  over MCP start faster.
- **"Worth remembering?" comes in more cases.** Recued also asks after a job done with a pack's own
  actions, after one that opened several files, emails or contacts, and after a yes that you gave
  later. It never asks about a change that did not happen. The recipe it drafts runs. To stop the
  question, turn off "Ask how it went when Recued did several things" in Settings, Privacy,
  Learning.
- **You see what a change to your things does before you save it.** Editing, lending, returning,
  reserving, replacing and deleting each show a review first, with the loans, bookings, reminders
  and tasks that will change. A newer change made elsewhere is not overwritten. If the connection
  drops, Recued looks whether your change was saved, so you do not save it twice. You can also
  replace an outdated photo of a damage.
- **Your Body opens on the reading that needs a decision.** Its settings use plain words, and an
  edit of a goal or a range shows the current unit before you save.
- **Data, Mail, Yours, Kitchen and Packs keep your place.** You return to the item and the search
  results you left, and Kitchen opens the right draft and asks before it drops one. Mail lists show
  the sender's name for new emails, and a snoozed email says when it comes back. In Packs, the Use
  tab finds the task you want. In Yours you can see what Recued must not remember.
- **Reception's pages are easier to work in.** Follow-ups, customer accounts, sign-offs, sign-ups
  and polls each have a page for the work itself, with what waits for you first. You can search the
  endpoints, and you return to the row or the filter you left. Drafts are kept, and an interrupted
  save is checked before you try again. The claim page warns before it shows a customer's token.
- **Seller pages ask before they change what customers have.** An import of packages shows the ones
  that are missing and how many customers each has, and keeps them unless you choose otherwise.
  Recued asks before it pauses an offer or removes its checkout link. Orders are listed by buyer,
  and Usage shows each customer's allowance.
- **Settings pages show first what needs attention.** Backups, storage, maintenance tasks, hostnames
  and key leaks put trouble at the top. Before an update or a rollback you see exactly what will be
  installed. A new server time zone is previewed, and Quiet hours follow it. Webhooks and paired
  devices are listed so that you can tell them apart, and a half-finished form is kept.
- **Discover brings in the packs that a recipe needs.** It asks first what access each pack gets,
  and says what is left to connect. Before, installing such a recipe, or updating one that belongs
  to a pack, could end in an error. A pack whose service needs no key is connected at once. If you
  use the Airbyte or Fivetran pack, update "Public Health - Airbyte" or "Public Connector Metadata -
  Fivetran" and press Connect and Save for it once.
- **Quotes, receipts and statements read like a letter.** They write £640.00, a day in words and no
  "Revision 0". A payment is named by its amount and its day. Receipts and reminders say "still to
  pay" where they said "recorded outstanding". Quotes that you already sent keep their words.
- **Reminders for missing documents bring their own link.** Update the Client Document Intake pack.
  "Chase the missing documents" then makes a new upload link for each reminder, and leaves out what
  the client has handed in. Clear the Upload link box where you saved one, for example in a
  schedule: a saved link is still sent, and stops working on its last day. You can start the
  reminder from Chat, open a request without a drop link, and correct a client's address, which ends
  the link that went to the old one. The board says which papers were handed in.
- **Meeting minutes and briefings name people and days.** The briefing before a meeting says who
  took each task on; if you do not want names in it, say so under "How to write it" in "Prepare the
  next meeting from its minutes". Emails say "03 Oct 2026" instead of "2026-10-03". "By Friday" in
  minutes, notes or a recording counts from the day of the meeting; for an older one, fill in its
  date. A meeting without a follow-up counts as late after three days. Installing a meeting pack
  brings Federated Projects with it.
- **Federated Projects counts effort in the project's own currency.** The report shows the hours
  also when a project has no currency. You can choose people from the board in Chat, and the board
  names those that an AI added but who never got onto the project. A project from another server
  says whose it is, such as "Projects from acme".
- **Recued reads an email as you see it.** It takes the text from the HTML version, without what
  that version hides. This applies to new emails.
- **Your server answers https on its public port.** It does so for every name whose certificate it
  holds, also after a restart. A proxy that you put in front only to get https keeps working and is
  no longer needed. More routers can open the port by themselves, also those that call themselves
  version 2.
- **Pairing says that a browser acts as you.** So does an AI that clicks in that browser. The
  Browser Bridge's Approvals switches now say that such an AI can approve too.

### Fixed

- **Recipes change only what you chose.** Fourteen recipes sent a value that you may not have
  chosen. Look at Squarespace products (made visible, their sale ended), Heroku dynos (set to
  Standard-1X), Zoho campaigns (set to "Planning"), Gmail vacation replies (the standard text) and
  shared tasks (priority "low"). In 34 recipes, a number box that nobody had filled in counted as 0.
  So look for an amount, stock, price, progress or rate of 0 in Zoho CRM deals, in BigCommerce and
  Squarespace products and in shared tasks.
- **Expense Ledger exports every row and the right amounts.** Expense Ledger could save a reviewed
  amount as zero, leave rows out of an export of more than 200, and misread card dates that were not
  written like 2026-12-31. Update the pack, check those months, and open Match receipts before you
  export one. If you asked an AI to add people, hours or minutes to a project of Federated Projects,
  open the project's board and add again what is missing there.
- **HubSpot compliance checks report what they find.** Five of them said that all was fine whatever
  their AI had found, and "Document Retention Checker" found every document in order. Update them
  and run them again. The checks of agency disclosures, marketing assets and compliance filings now
  use the rules in their settings for every state, so look at those rules first. Remove the two
  workflows called "Fair Housing Steering Detector" if you installed them. They judged buyers by
  their surname, and are no longer offered.
- **A booking keeps the time that its visitor chose.** A booking that you approved in Reception's
  Inbox may have been saved with a start that is off by the difference between your time zone and
  UTC: one hour in Paris, eight in Los Angeles, none in London in winter. Compare those bookings
  with what your visitors asked for. From this release on, a time that you leave alone is saved as
  the visitor chose it.
- **Recipes that find nothing to do no longer fail.** 35 recipes that wait until something is
  finished or answered, for Asana, ClickUp, GitHub, Jira, Linear, Trello, Zendesk and others, failed
  whenever there was nothing to wait for. 30 more, for Shortcut, Help Scout, QuickBooks, Vercel and
  others, had stopped since 26.9.20 with a message such as "must be string", or read nothing. After
  five failures in a row a schedule switches itself off, and it stays off after the update. Update
  the recipes, then look in Automation for "Stopped after failures" and switch each one on again.
  Follow-ups that were stuck may then close, each with a notice.
- **You are told whether an email went out.** One notice says when it certainly did not, and Recued
  asks you only when nobody can know. When Gmail reports that an email did not arrive, Recued knows
  that too. After a mail server was off, an automation tries again at its next time, where it turned
  itself off before. One failed request no longer makes a mailbox count as behind. An AI app that
  may use your mail but not your files can send an email that has no attachment.
- **A booking request shows all that it asks for.** Its page has the length of the appointment and
  the time zone in which the visitor picked the time. The page behind a message's link takes your
  yes, where it said that the request cannot be edited; for a file that nobody has checked for
  viruses, it says why not and where to look at it. An option that you pick on an approval link is
  saved in its words.
- **An email automation reads what its customer is answering.** When a customer writes "Tuesday is
  fine", its AI now also reads the earlier email, so it knows what was offered for Tuesday. A
  customer who wrote "I paid" no longer gets the next reminder when the mailbox reads only its
  inbox. The notice about a reply that goes in 10 minutes no longer says that it waits for your yes.
- **A scheduled prompt says what failed and why.** Its message names the action and the reason. It
  still sends its answer when one lookup failed on the way. After your yes it sends the real answer,
  where it only said that it was waiting for you. The morning's suggestions are no longer skipped
  after a day that you missed. The AI reads the weekday with each time, so it stops counting it
  wrong.
- **An AI's answer is lost less often.** When a model used up its room for thinking, Recued asks
  once more with more room. An answer that comes in parts, or with a bracket missing, is read.
  Claude models answer in Chat again. Chat says so when a model declines a request. If Settings says
  that an AI source cannot answer in JSON, press Test connection on it again, because the test was
  wrong.
- **Chat tells you what became of your yes, also when the AI fails.** When an AI gave no answer, a
  chat in Telegram, Slack or email showed only an error, and you never heard what became of the
  action you had approved. Now Recued says it there, and lets the AI try again after two minutes.
  "Continue" goes on with the exchange that it belongs to. Chat beside a page reads again after a
  save, instead of asking you to reload, and it fits a short phone. In a messenger, your reply to an
  older message carries what it answers.
- **Hundreds of contacts no longer hold up Chat.** With 500 contacts in one chat, Recued stood still
  for more than ten seconds before each AI call. A turn that reads hundreds of contacts now also
  keeps its answer.
- **Repeating events no longer run out of dates.** In a Google, Outlook, iCloud, Fastmail or
  Nextcloud calendar, a weekly meeting that nobody changed could end about 90 days after your
  server's last start, because Recued did not read on. Now the days ahead are read again. A calendar
  link from a school or an office also works when an event repeats every other week, or when the
  calendar was made with Outlook.
- **A search in mail or the calendar finds what it missed.** `from:` finds what a person sent.
  Several words, OR, quotation marks, and words with a hyphen or an @ now work. A search with words
  keeps to its dates, and the next meeting comes first. When a word finds nothing, the AI is told
  which languages the emails or events are in, and Chat no longer gives a similar email as the
  answer: it says what it did not find, and what that email leaves open. Asked for the deals of one
  contact, Recued shows only those.
- **You read why a change was refused.** The message ends with the app's own reason, for example
  that a period is closed in QuickBooks or Xero. A refused task, promise or booking says why too,
  and no longer tells you to check your connection. An AI is told each field that a pack's action
  takes, and a field that has no place in it is refused, where it was dropped without a word.
- **A run says when a program on your server may not start.** Before, it blamed the file or the
  photo. The result names the program and offers "Turn it on", also when the run went on past some
  items. "View result" leads to the whole result, on a phone too. For this, update Photo
  Attribution, File Toolkit, Video Frame Text and the packs for Cal.com meetings.
- **Removing or updating a pack leaves alone what you still use.** A recipe that two packs share
  stays with the pack you keep. A copy that you made of a pack's recipe keeps working after the
  pack's update; if yours stopped after an earlier one, set its `expected_version` once to the
  pack's version. A change starts a pack's own recipe once, also when it has to ask first. A pack is
  offered every connection for its service, whatever you called it. A pack from another publisher
  gets its tabs, and goals can use its recipes, once you install or update it again.
- **A pack's Access tab shows what is really on.** What "Read only" leaves off is shown as off, and
  one press turns it on for you. A refusal about your data names the tab where its switch is. A
  switch name that does not exist is refused, and the one you probably meant is named.
- **A pack made from an MCP server works for your AI apps.** An app reads what each action needs,
  and no longer has to name a connection. The pack has its own page and its name in Packs, and an
  approval says which tool of which server would run. A server that you add by hand has 90 seconds
  to start. On Windows, a server that starts with a plain `npx` now runs.
- **An AI reads the pages in your browser more exactly.** A step that did not run is no longer taken
  as your no, and a run that did nothing is no longer told as done. The AI learns when a dialog
  stayed open after a click. Tables that go over several pages are put together in one step.
- **A setting that holds a table can be edited.** An amount range for each deal stage showed
  "[object Object]", and 25 shipped recipes could not save any of their settings because of it.
  Settings that did nothing now work or are gone, in the HubSpot, FreshBooks and meeting recipes
  that had them.
- **"Undo Send" stays on the screen while its 20 seconds run.** A saved draft keeps the choice, and
  so does an email that comes back after you pressed it.
- **Some recipes that never worked now do.** These are "Public holidays for a country", "Recent
  earthquakes" and the day plan of Field Service Day Plan. "Hightouch Get send delivery status"
  works again, together with its pack, and so do the n8n pack's actions on tables and single runs.
  Deleting table rows in n8n asks you every time. Update them.
- **Posts and photos reach your Facebook Page.** They failed, because the Facebook pack sent them to
  a wrong address. Update the pack.
- **Queue Desk's public form gives each visitor a number at once.** It never gave anyone one. Update
  the pack, open the form's Recipe pairing page, join "Give a number when the form is sent" and tick
  "Let this form run unattended". "Turn new form submissions into queue numbers" now starts when you
  let a submission in, and asks you once more.
- **Document Search names what it did not search.** It said "Searched, no match" about documents
  that it had never opened: scans, those beyond "Max files", and all of them when the term had a
  bracket that was not closed. Now it says that the result is not complete. Update the pack.
- **A photo arrives under its own file name.** Update Job Photo Delivery for this, and look at the
  name before you send a photo, if it says more than you want to share. The page also says that your
  original still holds the place where the photo was taken, and which mailbox and address a send
  needs.
- **A camera on a schedule notices what moved since the last look.** Home Assistant Camera Alerts
  needs no public address for that. Update the pack.
- **An issue whose coding tool could not start is tried again.** "Work on GitHub Issues" does so at
  its next run, also when the tool was not signed in or Git could not make the folder. For issues
  left behind before this update, delete their empty branches and folders first. The result says on
  which branch and in which folder the work is, and a failed Codex run says why.
- **Several packs count and name things right.** Google Tasks reads from Google whether a task is
  done. "Scan an event folder" counts only the people that it added. The incident brief for Rootly
  holds only that incident's action items. "Explain the month" uses the entry's own description when
  a line has none. A warranty task keeps the receipt it was made from, and the email with a paid
  pass names what was bought. Update these packs.

### Removed

- **Three recipes are no longer offered.** "ClickHouse Cloud organization Prometheus metrics" is
  gone, because ClickHouse switched off what it read. The two HubSpot workflows called "Fair Housing
  Steering Detector" are gone, because they judged buyers by their surname.

## 26.12.14 — 2026-12-14

1,078 commits since 26.11.29.

AI automations arrive. "Email customer service", in Customer Support / Reply Desk, works each
customer email as a case in its own Chat and does on its own only what its grid allows, by how much
the case matters and what the action does; your approvals teach it, and "Wrong call" takes a lesson
back. A mailbox can reach back as far as you choose, up to all of its mail. Pursuits gain a pace,
milestones and tasks, and come up when they are due. Yours lends and services your things, Records
rows keep a history you can undo, tasks and projects track time, and Reception, Calendar and Files
do more for bookings, intake and sharing. Your AI can read text in a video or a picture on a web
page, and the web app makes better use of a desktop screen.

### Before you update

- **Update Recued before updating these packs.** The new versions of Browser Toolkit and Customer
  Support / Reply Desk, and the new Video Frame Text and Browser Image Lines packs, need this
  release; an older server refuses them and keeps the version it has. Video Frame Text also needs
  the Tesseract pack, version 5 or later.
- **Some browser improvements need Browser Bridge 0.0.17.** They include "Save selection to Recued
  Notes", reading text in a video, saving a video's frame as a picture, more kinds of clicks,
  scrolls and drags, and waiting until a video has played for a while. Until your Bridge updates,
  those steps say to update it. Updating Recued does not update your installed Bridge.
- **Payouts, Stripe refunds, ending a tenancy and Ashby decisions ask every time.** A payout through
  Stripe Connect, Adyen, Wise or Deel and a refund through Stripe now ask you each time, in your
  chat too, and "Always allow", "Allow in this chat" and approvals given ahead no longer cover them,
  so a schedule or trigger that makes one waits for you. So do Rental Book's "End a tenancy" and,
  with Ashby, moving an application to another stage and starting, approving or changing an offer. A
  payout or refund can be lifted on its pack's page.
- **Runs you do not watch ask before an action that may move money.** In a run started by a
  schedule, an event trigger, an auto-run, a webhook or a form, an operation that looks like it
  moves money, and whose pack does not say what it does, now asks you every time, whatever you
  allowed ahead. The money operations of Recued's own Records packs, such as Invoice Book's
  payments, run as before. If one you trust now asks, give it a lower rank on its pack's page.
- **Update "Notify on run failure" when Recued offers it.** Recued now reports a run that waited for
  your approval and never ran as failed, such as when nobody answered. The recipe's new version
  tells you of those but not of a run you declined; until you update it, declining a run sends you
  "Run failed".
- **Your pursuits come up once a week unless you choose otherwise.** Each pursuit now has "How
  often", and the ones you have start as "Weekly": your morning suggestions offer a step on one, and
  Close the day asks about one, only once a week has passed. To keep one daily, set its "How often"
  to "Daily" in Yours.
- **The hosted app's new controls need this release.** On an older server, most of what this release
  adds to the web app does not work until you update your server: AI automations, mail history and
  the new mail actions, a pursuit's new settings, lending, time tracking and Records history, and
  the new Reception, Calendar and Files tools among them. Bookings shows "Customer unavailable" for
  a booking linked to a customer until your server is on this release.

### Added

- **AI automations.** A recipe that supports it can now run as an AI automation, whose AI works each
  new email as a case in its own Chat. The first is "Email customer service" in Customer Support /
  Reply Desk. On the Automation page, "Switch over" asks where its AI runs, choosing nothing for
  you, and it starts in rehearsal, where it drafts and asks you before anything goes out. "Switch
  Auto on" first shows what Auto would let it do; with Auto on, what its grid lets go goes without
  asking, within limits that start at 10 actions an hour and 50 a day. "Pause its AI" stops it, and
  "Switch back" returns the recipe to how it ran before.
- **A grid decides what each AI automation does on its own.** Its AI rates each case Routine,
  Normal, Important or Critical, and Recued ranks each action, from "Look, draft" to "Pay, delete",
  by what it does, never by the AI's words. Each cell of the grid is "Auto", "Notify first", "Ask
  until learned", "Ask every time" or "Not allowed", starting from "Balanced", "Cautious" or
  "Hands-off". A reply always asks when the email reads as automatic or failed its sender check, or
  when it promises what your notes do not offer, and an action on another customer's record is
  refused and the case handed to you.
- **Notify first.** A cell set to "Notify first" tells you what the AI is about to do and then does
  it unless you choose "Stop", after a short wait or with Your day or Close the day. Today's
  "Waiting to go" lists what is about to go, and a newer email from the customer, your own answer or
  a pause stops a waiting reply.
- **Approvals teach it, and "Wrong call" takes a lesson back.** Where a cell is "Ask until learned",
  three approvals of the same action teach the automation to do it on its own for 30 days once Auto
  is on. The rules it learned are listed on its page and in Contracts, each with "End rule". "Wrong
  call" on a finished action resets what it learned from it, and "Review this cell" opens the cell
  that let it through.
- **Cases you can follow and take over.** A case's Chat shows its rank, its state, what its AI read
  and what it did. "Take over" stops the AI there and keeps its waiting reply as your draft, and
  "Hand back" returns the case. Each AI automation's "What it does" explains what decides its
  actions, "Its log" lists each action, who decided it and why, and Your day or Your week can carry
  "What your AI automations did". A case that turns Critical tells you at once.
- **Sales, bookings and hiring.** An email automation answers "Support", "Sales", "Booking" or both.
  Once you approve, a sales case becomes a task in Recued, a lead in Close or Zoho CRM, or a contact
  in Pipedrive, and its replies keep within your largest discount and to the prices its price recipe
  gives; the Shopify and WooCommerce packs add starter price recipes. "Booking" books, moves or
  cancels appointments on Cal.com, Acuity Scheduling or Calendly at your free times, and "Hiring"
  answers candidates in Greenhouse or Personio.
- **Follow-ups, invoice reminders, bills and renewals.** An automation can follow up a reply watch
  you give it, at most twice, and whoever asks to stop joins your stop list. "Remind clients about
  unpaid invoices" reminds each client whose Invoice Book invoice is unpaid and reads their replies,
  so one saying they paid withdraws the reminder waiting to go. "Handle bills and renewals" asks
  before a subscription renews or a trial ends, and after a bill was due, and drafts a cancellation
  when you choose "Cancel it". It never pays or cancels anything itself.
- **Tenants' repairs and rent.** With "Take tenants' requests" on, an email from a tenant on a live
  Rental Book contract becomes their request: it asks them for what is missing, hands you the
  repair, and asks you before it emails your contractor for a day. Rent still owing is chased 7 and
  14 days after it was due, each reminder asking you first.
- **Replies on YouTube and Discord.** "Answer YouTube comments" and "Answer Discord messages" draft
  a reply to each new comment on your videos, or message in the Discord channel you choose, and
  every reply asks you before it is posted. A reply does not post if the question changed or went
  meanwhile.
- **Paid documents and Shopify orders.** "Generate paid document" in Paid Document Fulfillment can
  work each paid order as a case and asks you before sending each document until three approvals
  teach it that template. "Follow Shopify orders" tells you when an order is cancelled, refunded,
  not sent in time or disputed, and acts on no order.
- **Rank a pack's operations, and add checks of your own.** On a pack's page, each operation shows
  the rank Recued proposes, which you can change. A payout or refund that asks every time can be
  lifted for payees you paid before, or "while its checks are proven". "Add a check" compares each
  call with evidence you choose, such as one of the pack's reads, or "A colleague's yes, by email",
  which waits until one of the people you name approves it from their own address.
- **Workflows, and what a run made or changed.** A dish can group its runs into workflows, each with
  its own page of steps and who let each through, and the Automation overview lists open workflows,
  "Stalled" ones under "Needs you", and "Done". A Records row lists the runs nobody watched that
  made or changed it, and a run's page in Logs lists the records it made or changed.
- **"Request a revision" of a chat's proposal.** In Approvals, say what should change, and Recued
  declines the proposal, keeps your words with it and opens its Chat to ask for a revised one.
- **Browser approval alerts.** In Settings → Approval & notifications, "Enable on this device" makes
  that browser alert you when a recipe needs your approval, even with Recued closed.
- **Choose how far back each mailbox reaches.** Adding a Gmail, Outlook or IMAP mailbox offers "Mail
  history": 1, 3, 5 or 10 years, or "All mail"; 1 year is the default. Recued brings in the emails
  it does not hold yet, newest first, and its status reads like "Bringing in mail: back to March
  2019, about 6 hours left". "Pause" stops before the next email and stays paused, through restarts,
  until you choose "Resume", while new mail keeps arriving. Mail received after this first read
  began counts as new and starts your recipes; the older mail it brings in starts none.
- **Bring in older mail later.** A mailbox's page shows where its mail history starts, and "Bring in
  older mail" reaches further back with the same choices, as old mail that starts no recipe. Recued
  keeps each copy until you purge it in Settings → Server → Storage.
- **Act on your mail from Recued.** In Data → Mail, "All inboxes" shows the Inbox of each Gmail and
  Outlook mailbox together, and "Snooze conversation" takes a conversation out of the Inbox until
  the time you choose. Archive Gmail email and work with its labels, file Outlook email with "Move
  to folder", "Link to project" adds a conversation to a project, and "Add task update" saves a
  progress update from an email on a task.
- **Send with a second chance.** With "Give me 20 seconds to undo sending" ticked, the composer
  holds an approved email for 20 seconds, and "Undo Send" opens it again as a draft. "Edit scheduled
  email" changes an email waiting to go out. Before you send, the composer lists replies that
  arrived meanwhile, "Insert available times" puts up to three free times into a reply, and a file
  from an earlier email in the conversation can be attached.
- **Be told when mail or a webhook stops arriving.** "Watch sync" on a mailbox's page tells you when
  its sign-in or sync needs attention. A schedule can "Require recent mailbox sync", and a webhook
  can "Expect a delivery" by a time, telling you when one is missing.
- **Choose when each pursuit comes up.** A pursuit in Yours has "How often" ("Daily", "Weekly",
  "Monthly" or "Off") and "Days of week", and its page says when its next step and evening question
  can come. "Pause" holds it until a day you pick.
- **A number to reach, milestones and tasks for a pursuit.** "Working toward" takes the number a
  pursuit works toward, and with a target date its page shows "Pace": "On track", "Behind" or "Far
  behind". A "Path" holds its milestones, and your morning suggestions can suggest one for a
  long-term pursuit. "Add a task for it" adds a task that counts toward it, and "History" keeps what
  you told Close the day and the tasks you finished.
- **Your chat looks after your pursuits.** With your approval, your chat can change a pursuit's
  settings, end a pause, and end a pursuit as "Reached" or "Let go" when you say so. In Today's
  "Daily stream", "My notes for suggestions" gives your AI notes such as "keep it short, nothing
  before 8:00".
- **Your messenger chats know what the app's chat knows.** On Telegram, Slack or Discord, and in
  email chat, your AI now gets your pursuits, the records and contacts your words name, and what
  waits for your approval, as in the app's chat, so "Went for a 5k" can count toward your running
  pursuit. Telegram shows Recued typing while it answers.
- **Lend, reserve and count your things in Yours.** An asset's Lending section records who has it
  and when it is due back, and "Reserve" books it for later dates. Assets can list what is "On
  loan", check which are free for given dates, pass a loan to the next reservation and block dates.
  A kit's "Check contents" marks each part found or missing, and a return with parts missing can
  pause its lending. "Equipment inventory" counts the equipment you choose, and "Replace asset"
  swaps in another asset and lets you move what was linked to the old one.
- **Service and reading history in Yours.** "Log service" on a vehicle or boiler records the work,
  its cost, a receipt and, for a vehicle, the odometer, and "Service history" shows the next service
  due, by date or mileage. A reading such as a Body's weight has "Reading history", and "Mark
  incorrect" takes a wrong reading out of trends while keeping it.
- **Recover, merge, link and undo Records rows.** A deleted row can go to "Recently deleted" for 30
  days. "Review duplicates…" merges rows that share a value, with "Undo merge" for 30 days, and
  "Related records" links rows across your Records packs. "Change history" lists a row's changes, a
  change you confirmed can be undone, and the latest CSV import offers "Review undo" for 30 days.
  "Edit selected rows…" gives one field a new value on several rows after you review them.
- **Track time on tasks and projects.** A Recued task has "Start timer" and "Stop timer", and "Log
  time" adds time worked earlier; time can be edited, moved or split until it is billed. Saving time
  needs Billable Hours, and Today's "Time to review" lists stopped timers whose time is not saved
  yet. A project totals its "Logged time", can have a "Time budget (hours)" and forecasts the total
  against it.
- **Plan a project's dates.** "Replan dates" moves a project's target date and the deadlines of the
  tasks you choose together, "Compare dates" shows what moved since the dates you agreed, and "Put
  work on hold" holds a project's reminders until "Resume project work". "Close out project" moves
  the open tasks you pick to another project and keeps a record of what moved and what stayed.
- **More for tasks.** A task can have a "Checklist" of up to 30 steps, and moving a deadline past
  those of tasks that depend on it offers to move theirs too. "Review duplicates" compares a task
  with a likely match from another task source. "Hand off selected tasks" shares several tasks
  through one link, where their recipient can report each done, and "Complete with evidence" saves a
  note and a file with a completion.
- **Repeating tasks and reminders.** "Reschedule this and following" moves a repeating task from the
  current occurrence, "Undo completion" reopens its latest completion, and "Undo date changes"
  restores due dates changed together. A reminder can ring "Before the task deadline" and move with
  it, and one that has rung offers "Create follow-up task".
- **Notes from Markdown folders, and checklists that become tasks.** "Import Markdown folder" turns
  a folder of Markdown files into notes and keeps the links between them, and importing it again
  matches renamed files to their notes. "Track as tasks" makes tasks from the checklist items you
  pick. "Version history" compares a note with its last 10 saved versions and restores one, "Share a
  copy" makes a link to a copy you review first, and a note or a project can keep saved files. A
  deleted task or note goes to "Recently deleted" in Data, and "Resolve note draft" settles a draft
  whose note changed since you started it.
- **Booking links: available times, waitlists and teams.** A scheduling link can hide times that
  overlap Recued's own calendar or a booking you confirmed from it, and "Special hours" closes a
  date or changes its hours. "Enable waitlist" lets a visitor who finds no time join a waitlist, and
  "Offer a time" holds a time for the first one who fits. A "Pre-appointment form" sends each new
  booking one of your intake forms. "Set up booking team" offers a time when one of up to 8
  teammates is free and assigns one when you confirm.
- **Session sign-ups and availability polls.** Reception's "Session sign-ups" turns an upcoming
  event in your calendar into a public page with up to 200 seats, a waitlist when it is full and a
  roster to check guests in. "Availability polls" asks up to 20 guests, each by a private link,
  which of 2 to 5 times suit them. Recued emails nobody: you share each link.
- **Intake forms do more.** A form can send each request type somewhere different once you approve
  it, such as a task, a booking or a contact. "Requested items" takes rows of items and quantities,
  a visitor can add details after submitting, and a "Reply deadline" puts the requests waiting for
  your answer under Reception's "Replies due", and on Today when they are overdue.
- **Collect client documents.** A Client Document Intake request offers "Share checklist…": one link
  where your client uploads the missing items, each waiting for you to "Mark received". "Expiring
  documents" lists items running out, and "Repeat monthly…" prepares a client's documents to collect
  each month. Recued never emails your client.
- **Customer jobs.** An account's "Open work" lists its jobs that still need something, with each
  one's next step. "Start project" makes a project for released work, a completion request can
  attach files the customer downloads, and "Bill in two stages" splits a quote into a deposit and a
  balance in Invoice Book. "Request a purchase…" sends an approver a private link to approve a
  supplier's quote, and Job Status Board's "Edit details…" corrects a job.
- **Calendar feeds, imports, invitations and weekly events.** "Calendar feed", in Connections →
  Calendar, subscribes to a published iCalendar link, read-only, and "Import events" adds events
  from a .ics file to Recued's own calendar. "Needs reply" lists the Google and Outlook invitations
  you have not answered. "Repeat weekly" makes a new event a weekly series, which can be changed,
  skipped or ended from one occurrence on.
- **Share your busy times, and reschedule with a poll.** "Share busy times…" makes a link that shows
  your next four weeks as "Busy" blocks with no titles or guests, and "Reschedule with a poll" asks
  a Google meeting's guests to pick a new time before you move it.
- **Events linked to your work.** "Block time around event" adds busy time before or after an
  appointment, such as for travel, that moves with it after you review it. A recurring meeting can
  keep one "Meeting notes" note and shows "Open follow-ups from earlier meetings", and "Schedule a
  follow-up prompt" runs a request after an event ends.
- **Share files with a link, and work with their versions.** "Share selected files" puts up to 100
  saved files behind one link, for up to 30 days, and a single file's link can be for one recipient,
  who enters a code Recued emails them. "Active download links" lists the live links and their
  downloads. "Request a new version" makes an upload link for a file, "Compare versions" shows the
  text that changed between two versions, an email attachment can be saved as a file's new version,
  and "Make PDF searchable" adds a searchable version of a scanned PDF, read on your server.
- **Run a recipe on several items at once.** Select up to 25 saved files, Records rows or form
  responses and choose the recipe to run, and the batch runs it for each in turn, each asking as a
  run you start would.
- **Contacts.** "Log interaction" records a phone call or a visit on a contact's activity.
  "Recipient groups", under "More", keeps groups of up to 100 contacts to email together, and "Pause
  automated email" on an address skips email to it from runs you did not start.
- **More in Chat.** "Read only for this message" lets Chat look things up without changing anything,
  "Revise question" starts a new Chat from a question you sent, and "Changes" lists what a
  conversation changed. "Save draft" keeps what you typed on your server, to resume on another
  device. A PDF in Google Drive, OneDrive, SharePoint, Dropbox or Box offers "Ask about this file".
- **Schedules and runs.** "Run on a schedule" offers the first or last working day of each month,
  skipping the closed dates you list, "Pause until…" pauses a recurring schedule, and "Skip next
  run" skips one run. "Keep run" keeps a run through every clean-up, a run refused before it began
  offers "Prepare retry", and "Compare runs" sets a run beside an earlier successful run of its
  recipe. A trigger on CRM deals offers "Trace next change" and "Pause for a deal".
- **Dishes, AI models and Kitchen.** "Dish groups" sets a value once for several dishes. In Settings
  → AI / Models, "Compare models on a saved recipe case" runs one AI step on two of your models side
  by side, and "What used my AI budget?" shows today's tokens by kind of work. In Kitchen, a new
  step can go where you choose, "Move…" moves a step, and a failed run can become a recipe test.
- **Monthly retainers in Billable Hours.** "Monthly retainers", on the pack's Use tab, keeps each
  engagement's included hours and overage rate and shows a month's hours used and left. "Close
  month…" puts any overage in Invoice Book as a pending item, billing a retainer month the usual way
  is refused, and Today's "Client retainers" says when use reaches your reminder level.
- **Recover one note or file from a backup.** In Settings → Backup & Recovery, "Recover one item"
  opens a backup with its recovery key and recovers a note or a saved file as a new one, leaving
  everything else as it is.
- **Use the web app on your devices.** On a phone where the web app is installed, share a photo or
  PDF of up to 64 MiB to it and save it to Files, or a link or text to save as a note or add to one.
  A saved file or a calendar event can be kept on a device for offline use, and "Browser reminders"
  gives timed reminders on that device while Recued is closed.
- **Read text in videos and pictures on web pages.** The new Video Frame Text pack reads words drawn
  into a video, from the frame on screen or from up to ten frames of a paused video. The new Browser
  Image Lines pack's "Read a line in a browser image" finds the line beside a label you name in a
  picture: Tesseract on your server finds it, and only that line goes to your vision model. Both
  need "Allow screenshots" in the Browser Bridge.
- **Save screenshots and files from web pages.** Browser Toolkit's "Save a screenshot of a web page"
  saves the page, one element, or a paused video's frame to your files with the name you give. A
  large file saved from a web page downloads faster when its site allows it.
- **More your AI can do in web pages, with Browser Bridge 0.0.17.** It can triple-click, middle- and
  right-click, turn the mouse wheel or drag with keys held, and drag between two points inside one
  element, such as to select text. Table and list reads say more about the whole table or list.
- **Save a selection to your notes.** With Browser Bridge 0.0.17, "Save selection to Recued Notes"
  in Chrome's menu for selected text sends it, with the page's title and address, to your server,
  and your Recued web app opens to put it in a note.

### Changed

- **Your morning suggestions offer steps only where they are due.** Up to two pursuits a morning get
  a step, each at its own time in a free part of the day, and each step says why it is due, such as
  "8 days since your last session". After a bad night they suggest a lighter day, and after a no
  about the thing itself, such as "I hated it", they suggest something else.
- **Close the day asks about your pursuits and records more of what you say.** What you say about a
  pursuit is recorded toward it, and on or after its target date the evening asks "How did it go?".
  Something you did on another day, such as "I ran the race on Sunday", is recorded on that day, and
  a task you finished before it was due is ticked off.
- **AI apps see a title for every Recued tool, and whether it only reads.** Each tool Recued offers
  an AI app now has a title, such as "Search your contacts", and says whether it only reads; every
  other tool says it may change things. AI apps are no longer offered the scheduled prompts' tools,
  which refused every call from an app.
- **A changed tool on an MCP connection waits for your review.** When the MCP server behind a
  connection changes a tool's inputs, a step that calls it stops and says to review it, and "Review
  changed tools" in Settings → Connections lists what changed and the recipes that use it.
- **Mailboxes catch up with far less reading.** After the server was off for a week or so, a Gmail
  or Outlook mailbox compares what changed with Recued's copies instead of reading every email
  again, and Outlook's first read downloads each email once instead of twice. An email you deleted
  in Gmail or Outlook while Recued was off is now deleted from Recued too.
- **Accepting an invitation checks your schedule first.** "Accept" first checks your other events
  and confirmed bookings, and when something overlaps, "Review before accepting" shows it before the
  organizer hears anything.
- **A task waits on the commitments linked to it.** A task with a linked commitment shows "Waiting
  on" it, in Tasks and Today, until the commitment is fulfilled.
- **"Pull hours into pending items" opens a review first.** Running it from Packs opens "Review
  hours before billing", where you choose an engagement and dates and tick the hours to bill.
- **Paid documents' AI drafts are the body alone.** In Paid Document Fulfillment, your template
  gives the title, heading, recipient and date, and the AI drafts only the body, with no sign-off
  and nothing in brackets to fill in. Update the pack when Recued offers it.
- **A watched folder can move.** "Change folder path" on a watched folder points it at a new path,
  after a preview.
- **The web app makes better use of a desktop.** Today, Mail, Calendar, Data's lists, Records,
  Memory, Files, Logs, Automation, Packs, Stats and Kitchen now use the width: details sit beside
  their list, filters fold under "Filters" and other tools under each page's actions menu, and
  toolbars and the buttons that act stay in view as you scroll. Kitchen's recipe editor keeps its
  outline and Steps toolbar in reach, and choosing a step, or where to add one, is a search.
- **Lists on a phone keep your place.** Contacts, Projects, Bookings, Records, Files, Packs and the
  other lists keep their paging and main actions within reach, and coming back from a row, with the
  page's Back or the browser's, returns you to the same filtered page and row. On a phone, Today
  opens with "Attention" shortcuts to due reminders and ready drafts.
- **Some controls have new names.** In Logs' list of active work, "Kill" is now "Stop run", or "Stop
  waiting" for a call still queued, and "Promote" is "Move to front". A commitment's "Done" and
  "Cancel" read "Mark fulfilled", or "Acknowledge" for a renewal, and "Cancel commitment". Pairing's
  "I have a recovery key" and "Make a new one" read "Use a recovery key" and "Create a recovery
  key".
- **Testing a recipe in Kitchen.** On a desktop, "Tests & releases" leads to trying a recipe for
  real, saved tests, capturing a run and reviewed releases. A failed check shows what it expected
  beside what the last run produced and links to the step that changed, and failures come first.
- **Run reviews and results.** In Approvals, "Run reviews" is a table of each run's outcome and
  operations that "Outcome" can narrow to the runs that need checking, and a run's review in Logs
  leads with what to do next. The Run a Recipe dialog keeps its "Run", "Schedule" and "Trigger" tabs
  in place, and "View result" or "View error" brings a result out of view into sight.

### Fixed

- **Text from outside is sent as written.** When a recipe passed outside text, such as a customer's
  email, a vendor's answer or your AI's output, to a connected service, any `{{…}}` in it was filled
  in from the run's own settings and earlier steps before it was sent. It now goes as it was
  written, a `{{…}}` you type in chat or an AI app is no longer erased, and some Stripe, CircleCI
  and Elasticsearch operations reach the right address again.
- **Close the day records your evening after one question.** When your reply left items out, it
  asked about them and did nothing else until you answered, so some evenings were never recorded. It
  now asks once, does anything else you asked straight away, and records the day from your answer. A
  closed day no longer comes back to be closed again.
- **Your day and Your week keep their AI suggestions.** They could come without them when your
  server came back after their time, when your AI took over 3 minutes to answer, or when your AI
  service was briefly paused. A meeting whose place is "Online" or "Zoom" is no longer taken as a
  place to travel from, and on Today the day's "Suggestions" are at the top again, as before
  26.11.26.
- **A slow AI answer is no longer cut off after 5 minutes.** In Chat, Telegram, Slack, Discord and
  email chat, a reply your AI took longer than 5 minutes to give failed. Recued now waits for it,
  and "Stop" ends it at once.
- **Messenger and email chats hide addresses from your AI.** Telegram, Slack, Discord and email chat
  sent your AI email addresses and names as written, where the app's chat puts stand-ins in their
  place. They now use stand-ins too, and your answer has the real ones.
- **Answers you send by email are read in full.** An approval, a reminder or Close the day answered
  by email could lose your answer when you typed it in Outlook below the quoted message, or above a
  phone's footer or a signature.
- **Gmail no longer stores an email's attachments again each time it reads the email again.** A
  catch-up, a restart or a label change saved each attachment as a new file beside the old one, and
  started recipes waiting for received files again.
- **Mailboxes recover on their own.** A mailbox whose sign-in failed as Recued started is tried
  again, waiting longer each time, instead of only at the next restart. An IMAP server that turned a
  sign-in away because it was busy no longer marks the sign-in as expired, and an IMAP folder its
  server renumbered while Recued was off is no longer read again in full and stored twice.
- **A connection call that succeeds with no content no longer reads as failed.** A service that
  answered "204 No Content" while naming JSON as its content type made a call that worked show as
  failed.
- **Re-adding a Records pack you already have is no longer refused.** Adding a bundled Records pack
  again from Packs was refused as "changed since it was reviewed".
- **"Find a time" suggests times on busy days.** On a date with more than 12 events it suggested
  nothing; it now looks through up to 200 events in each calendar for that date.
- **Smaller fixes in the web app.** A failed install from Discover says so instead of looking as if
  nothing happened, the Automation page keeps the keyboard focus when an event trigger runs, a
  Reception link started from a template reads as a new link, and Kitchen marks a recipe test's
  invalid JSON on a desktop.

## 26.11.29 — 2026-11-29

46 commits since 26.11.28.

An AI app that starts `recued --mcp` now works through the Recued already running on your computer,
as an app that connects over the network does: it gets every tool its contract grants, sees a tool
you grant later without restarting, and is told when a change it asked for completes, on Windows
too. An MCP server with its own private HTTPS certificate, such as OfficeRoutines on another
computer, can be added from its setup file. A record's "Chat about this" says "Continue in Chat"
once its Chat has history, and saved views, contacts and projects fit a desktop screen better.

### Before you update

- **`recued --mcp` now needs Recued running.** With Recued stopped it used to start a reduced copy
  of Recued. Now it waits a few seconds for Recued to answer, or up to 30 while Recued is starting
  or updating. Otherwise it tells the app that Recued is not running and how to start it. Recued
  starts when you log in unless you turned that off.
- **An app that starts `recued --mcp` with no key needs a saved key.** It used to get no tools. Now
  it is told why, and Recued lists the app, so `recued mcp-key set` can offer it.
- **"Import MCP setup file" needs your server on this release.** The web app offers it on every
  server, and an older server saves the connection without its certificate authority, so the
  connection cannot reach its MCP server until you update.

### Added

- **`recued --mcp` uses your running Recued.** Each message an AI app sends through
  `recued --mcp` goes to the Recued running on that computer, through a door only your account can
  open: a socket file on a Mac or Linux, and on Windows a pipe that proves itself before anything is
  sent. The app gets the same tools, contract check and approvals as an app that connects over the
  network. Every tool the contract grants works, a tool granted later appears without restarting the
  app, and the app starts at once.
- **Notices through `recued --mcp`.** An app is told when a change it asked for is approved and
  completes, and when a recipe it started calls back. A notice sent while the app's connection was
  down, such as while Recued restarted, reaches it when it reconnects. An app that connects over the
  network and resumes its stream from the last event it received gets the same.
- **Import an MCP setup file.** In Connections → Apps & APIs, a new MCP connection over Server-Sent
  Events offers "Import MCP setup file". OfficeRoutines makes one for a server with its own private
  HTTPS certificate. Importing it fills in the address, the key and the certificate authority, and
  Recued trusts that certificate authority for that address only. "Use system certificate trust"
  goes back to your computer's usual certificates.
- **"Continue in Chat" on records.** A contact's, event's, project's, booking's or commitment's
  "Chat about this" reads "Continue in Chat" once its Chat has history, as an email's does. Either
  label opens the same Chat.

### Changed

- **Saved views on a desktop.** Reviewing, copying and managing saved views, and comparing two
  competing changes to one, open in dialogs. Groups of saved views sit side by side, and their
  alerts sit in Data's toolbar, which is now one row.
- **Contacts on a desktop.** Two possible duplicates are compared side by side, a decision to keep
  two contacts apart stays in view, the controls for importing from a file or a CRM stay beside the
  review, and the editor's fields line up.
- **Projects on a desktop.** A project's tasks and notes switch in place, and its task controls and
  attention summary take less room.
- **Records keep their change history and drop old delivery receipts.** Each record's change history
  stays, and Settings → Server → Storage shows it as "Records change history". The delivery receipts
  of a change that finished delivering more than 30 days ago are deleted.
- **Schedules and triggers keep less bookkeeping.** What a deleted or replaced schedule or trigger
  left is cleared, as are a schedule's past runs after 30 days and a trigger's seen events after 90,
  never one an approval still needs. So the very same event delivered again more than 90 days later
  runs again.

### Fixed

- **A file sent to a Reception drop link is kept while it is being saved.** A clean-up for disk
  space could delete it before its request was recorded. A clean-up now keeps anything written in
  the last hour.
- **Recued waits out Gmail's quota when it checks whether an email went out.** When Gmail refused
  for quota, that check failed at once, so Recued could ask "Did this email go out?" where your Sent
  folder would have answered. It now waits briefly and reads again.

## 26.11.28 — 2026-11-28

160 commits since 26.11.26.

Each email conversation, contact, event, project, booking and commitment keeps one Chat, and an
answer about an email can become a reply draft, from Telegram and Slack too. What a recipe's AI
writes now asks before it reaches anyone, even in a run you start, and a send you keep approving
can be allowed for 30 days. Storage can delete old copies, conversations and webhook messages from
before a date you choose, and when the disk runs short Recued stops storing rather than deleting.
Tasks repeat, files keep versions, a project can start from another, and with Browser Bridge
0.0.16 your AI can do more in web pages.

### Before you update

- **Update Recued before installing or updating Browser Toolkit.** Its new version needs this
  release; an older server refuses it and keeps the version it has.
- **Update Recued before installing OfficeRoutines.** On an older server, the pack Recued made from
  your OfficeRoutines connection stays beside it, so your chat is offered each tool twice, and
  removing that pack removes the connection too.
- **Some browser improvements need Browser Bridge 0.0.16**, which is being submitted to the Chrome
  Web Store. They include clicking at a spot within an element, clicking with Shift, Control, Alt
  or Command held, turning the mouse wheel over part of a page, dragging selected text, getting the
  file an export prepares when Enter or Space is pressed, and the keys and fuller page reading
  below. Until your Bridge updates, a step that clicks at a spot, clicks with keys held or turns
  the wheel says to update it, and everything else works as it did with 0.0.15. Publishing Recued
  does not update your installed Bridge.
- **Recued now keeps 2 GB of your server's disk free**, or the database's size plus 512 MB if that
  is more. If the disk has less free when you update, new mail and calendar copies wait and uploads
  are refused until there is room. Nothing is deleted, and Settings → Server → Storage says which
  kind of data grew most.
- **Old webhook messages are cleared out when this release starts.** Each message has shown when
  it can be cleared out, but only "Clear out what can go" did it. Now Recued does it every hour:
  what a webhook was sent goes after 7 days, and a message with its events after 45. To keep what
  an older message was sent, open it in Settings → Connections → Webhooks and copy it before you
  update; afterwards, "Keep this message" keeps one.
- **The hosted app's new controls need this release.** On an older server, repeating tasks, file
  versions, copying a project, branching a Chat, one Chat for each email conversation or record,
  preparing a reply when they reply, keeping a webhook message or a turned-away Reception request,
  "Remove without replying" and Storage's new clean-ups cannot be used until you update it.

### Added

- **One Chat for each email conversation.** "Chat about this" on an email opens its conversation's
  Chat, and "Follow this work" uses the same one; once that Chat has history, the button reads
  "Continue in Chat". The Chat names the email it follows, with how many emails it holds and how
  many arrived since its last answer. A question about text you select in the email goes there, and
  your AI reads the conversation when your request needs it. Deleting followed work says its Chat
  stays, with any notes it was given; following the email again continues that Chat, where your AI
  treats the deleted work's notes as history, not as something you said.
- **Reply drafts from Chat.** When an answer proposes a reply to an email that same turn read,
  "Save as reply draft" opens it in the reply composer for you to edit and send. This works in any
  Chat, so you can ask "I have this reply from Anna, how should I respond?". While you write a
  reply, "Ask Chat about this draft" opens the conversation's Chat with your draft, and "Update my
  draft" puts the answer into its text, only while your draft is as you left it. An email you saved
  a reply to offers "Open draft", with "Start another reply" beside it.
- **Reply drafts from Telegram and Slack.** Ask your Recued chat there how to answer an email, and
  its answer names the email; reply "Save" to keep it as a draft in Recued and in your mailbox.
  Replying to a "Reply received" alert reads that email first. Only you are offered it.
- **An answer ready when they reply.** A reply watch can "Prepare a reply in Chat when they reply",
  and a Chat that follows email can "Prepare an answer when a reply arrives": your AI reads the
  reply and proposes an answer in the conversation's Chat, and you are told "Reply ready to
  review". Both are off until you turn them on and never send anything, and a Chat does this at
  most three times a day, once the newest reply is 10 minutes old.
- **One Chat for each contact, event, project, booking and commitment.** "Chat about this" on one
  reopens its Chat, instead of starting a new one each time.
- **Branch a Chat.** "Branch from this answer" under an answer opens a new Chat holding the
  conversation up to it, with its quotes, sources, the emails and events it was given and the file
  versions it used, and "Original answer" leads back; the original Chat is unchanged. A branch of
  an email's Chat keeps reading that conversation. A Chat on Telegram or Slack, or one holding
  history from another server, cannot be branched.
- **Always allow a send you keep approving, for 30 days or 100 uses.** A recipe you run yourself,
  and each of your schedules, event triggers and auto-runs, now learns from the asks you answer, as
  your chats do. Once you have approved the same send to the same people in three runs within 30
  days, the next ask offers "Always allow (30 days / 100 uses)", saying what it lets happen and to
  whom. It covers those addresses only, so a send to anyone new still asks. In Contracts, a request
  learned from your chats offers the same button in place of "Accept".
- **Clear out old copies and history from before a date.** In Settings → Server → Storage, "Delete
  older than…" now also takes each mailbox's and calendar's copies, received files, conversations,
  webhook messages and page and link visits, and can go by a Records kind's own dates instead of
  when each row was saved. Your mail and events stay in your mailbox and calendar: Recued deletes
  its own copies, with the attachments only those emails used, stores nothing from before that date
  again, and marks the row "(kept from …)" until "Fetch older again…" brings them back, which starts
  no recipe. A file goes only when its original is elsewhere and nothing uses it, a conversation
  still in use stays, and the last 7 days of visits stay for the Abuse Inbox. The preview says what
  stays and why before anything goes.
- **Give freed space back to the disk.** Deleting data leaves room inside Recued's database that
  the disk does not get back. With the server stopped, `recued compact` returns it. It is refused
  while the server or an update runs, keeps the database encrypted, checks its copy before
  replacing anything, and puts the original back if anything fails; `--keep-old` keeps the original
  beside it.
- **Keep, export and clear turned-away Reception requests.** In Reception's "Dismissed / expired"
  view, "Keep this request" holds one as evidence, which Recued never clears, and a turned-away
  request no longer offers Approve or Reject. "Export these requests" saves them all as one JSON
  file. "When to clear these…" clears them a number of days after you turned them away, with what
  the visitor sent when nothing else uses it, while a drop's file in Data → Files stays; it is off
  until you choose. "Remove…" removes one now, and for a file sent through a drop link asks whether
  to remove the file in Data → Files too.
- **Keep a webhook message.** "Keep this message" on a message in Settings → Connections → Webhooks
  keeps it, its events and what it was sent past the time they would be cleared out, until "Stop
  keeping it". The list marks it, and Storage and "Clear out what can go" leave it alone.
- **Tasks that repeat.** A task in Recued can repeat every week or every month, the next one made on
  schedule or once you complete or skip the last, in your time zone. Its "Repeat schedule" lists
  recent occurrences and offers "Pause repeat", "Resume repeat" and "Skip this occurrence".
- **Files keep their versions.** In Data → Files, "Update file" adds a new version or replaces the
  current one, and "Version history" lists older versions with when each was saved, to restore or
  delete one at a time or together. Before a delete, a file lists what else uses it outside your
  conversations, such as a mail draft, a follow-up, an asset or a Records row, and it cannot be
  deleted while a send or a run is using it.
- **Start a project from another.** "Start from this project" makes a new project with the tasks
  you choose, a new name and an optional target date. Due dates move by the change in target date,
  keeping each task's time of day, and "Include task descriptions" brings their descriptions.
- **Remove an invitation without replying.** An Outlook invitation, and a Google one from an
  organizer outside Google, such as on Outlook or iCloud, offer "Remove without replying" beside
  Accept, Maybe and Decline. It takes the invitation off your calendar without telling the
  organizer, so an invitation from a spammer can go without confirming your address.
- **OfficeRoutines.** The new OfficeRoutines pack lets your AI work in Excel, Word and PowerPoint
  files on your own computer through your OfficeRoutines connection: read and change cells,
  paragraphs, slides and shapes, add, move or delete them, make several edits at once, copy a
  document or make a PDF of it, and replay edits you recorded in Office on other files. A document
  open in Office with its OfficeRoutines pane changes on screen, and a change can stay unsaved for
  you to review. Reading never asks; a change from chat, a schedule or an AI app waits for your
  approval.
- **More your AI can do in web pages, with Browser Bridge 0.0.16.** It can click at a spot within
  an element, such as a place on a map or a chart, click with Shift, Control, Alt or Command held,
  and turn the mouse wheel over part of a page, such as a map that zooms or a panel that scrolls on
  its own. It can drag text it selected onto a field or into an editor, and pressing Enter or Space
  on an export button hands back the file it prepares, as a click does. Each asks as clicks do.
- **Keys act more as they do for you, with Browser Bridge 0.0.16.** A letter or digit pressed goes
  in at the cursor, and date and time fields take typed digits. Control+A or Command+A selects all,
  copy and cut reach the page, Control or Command with B, I or U sets bold, italic or underline in
  an editor, Control (Option on a Mac) with Left or Right moves a word, and Redo works as Undo does.
  Escape also closes a page's pop-up, the arrows, Home and End move through lists and dropdowns,
  Alt+Down opens a dropdown, Space and the arrows scroll the page, and Tab moves through frames.
  After Tab your AI is told what has the focus, and after selecting, what it selected.
- **Pages and tables read more fully, with Browser Bridge 0.0.16.** Reads now also mark
  struck-through text, show quotation marks as the page draws them, read text cut short with "…" as
  it shows, number lists in Roman numerals and the page's own counters, label icons drawn from a
  shared set, name the error message a field points to, and tell a progress bar that is still
  working from one at zero. A table marks struck-through cells, and keeps each cell under its
  column when it shows only part of a larger grid.
- **More of the app laid out for desktop.** In a wide window, creating and editing projects,
  commitments, bookings, reminders, occasions, episodes and assets uses the width, as do Memory's
  editor and import, your daily and weekly stream settings, a Body's readings and its Apple Health
  Shortcut, a pursuit's progress, an asset's rules, attachments and automatic updates, and a
  recipe's run and results. Long reviews keep their buttons in view, such as installing, updating
  or removing a pack, installing a recipe, a CSV import and changing several reminders. Packs docks
  its catalogue preview and opens "Installation health and repair" from its list, Contracts gives a
  contract's recipes and operations a workspace you can search and keeps what runs without asking
  in its toolbar, and activating an automation's tested setup opens a review.

### Changed

- **What a recipe's AI writes asks first, even in a run you start.** When an AI step decides what
  goes to someone other than you, or whom it goes to, or picks the record a change touches, Recued
  asks at that change, after the AI has written it, and the run goes on with exactly what you saw;
  before, a recipe you ran yourself made it without asking. What the AI only fills in inside
  Recued, or a change to a record the recipe names itself, does not ask. Schedules, event triggers
  and auto-runs follow the same line: a send still asks, and a change only you see, to a record no
  AI picked, now runs without asking. The ask shows each value the AI decided and its text in full,
  and says "Its AI decides what it writes."; an ask sent to Telegram or Slack shows up to 4,096
  characters of it, then "… (the rest in Recued)".
- **"Always allow" says whom it reaches, and where to turn it off.** On an ask, a trigger's page and
  the approvals you gave ahead, each send says whom it can reach: "whoever writes to you", "the
  people in its settings", "whoever its AI picks", the recipe's own addresses, or "anyone". A
  recipe's page lists its automations' "Always allow" under "Runs without asking", and an
  automation's "What it may do without asking" opens by itself while one is on. "Turn off Always
  allow" there also ends that automation's "Allow this session" and anything it learned; the
  automation keeps running and asks you again. Your chats' and AI apps' cards in Contracts say
  "Stop allowing" in place of "End it".
- **Your copies take what the disk allows.** Mail and calendar copies and received files no longer
  have a fixed 512 MB limit each. At the free space Recued keeps, new mail and calendar copies wait
  and uploads are refused, then carry on once there is room, and a notice says when the disk is
  nearly full, full or has room again. Nothing is deleted on its own: a mailbox past about 370 MB
  used to lose Recued's copies of its mail older than a year. Storage shows the disk's free space
  and what each kind added in the last 30 days, and an upload is refused only when it does not fit
  or is over 1 GB.
- **Webhook messages are cleared out on schedule.** What a webhook was sent goes after 7 days, a
  message and its events after 45, and a turned-away message's summary after 7, checked every hour,
  as each message's dates said; before, only "Clear out what can go" did it. Anything a run, a
  retry or a message that did not reach its recipe still needs stays.
- **Your chat knows who your work is with.** It is told who a task is assigned to, which contacts a
  note or a project names, and who a commitment is with and how much it is for, and it reads that
  person by the contact on file, so "What is their email address?" is answered at once, even beside
  another contact of the same name. A commitment, booking or event you add with "Add records" is
  the one your chat works with, as tasks and notes already were. AI apps are told only of contacts
  their contract can read.
- **A pack made for an MCP connection replaces the one Recued made from it.** Installing one, such
  as OfficeRoutines, retires the pack Recued generated from that connection's tools and keeps the
  connection, so your chat is offered each tool once. The connection reads "Served by a pack", and
  connecting it again makes no second pack.
- **Google invitations from outside Google can be answered.** Accept, Maybe and Decline on Google's
  copy of an invitation from an organizer on Outlook, iCloud or another calendar said "Organizer
  notification could not be verified for this invitation"; they now answer it, and Google emails
  your reply to the organizer. A recipe's answer to such an invitation tells the organizer too.
- **Saving a large file from a web page keeps going for up to 5 minutes** while it is still
  arriving, instead of 2, with Browser Toolkit's new version. A site that sends nothing for 20
  seconds is still let go.
- **Adding an MCP connection offers Server-Sent Events and stdio.** WebSocket, which Recued could
  not use, is no longer offered; one you saved still opens for editing.
- **When the app cannot reach your server,** its steps include one for a Mac server with a watched
  folder on a version before 26.11.22, which can stop at a restart: on that Mac, run
  `recued update apply`, then `recued start`.

### Fixed

- **Gmail syncs finish when Gmail slows Recued down.** When Gmail refused a read for too many
  requests a minute, a mailbox's first sync, or its catch-up after the server was off for about a
  week, failed and started over. Recued now waits and tries the same read again, for up to five
  minutes.
- **New Gmail mail arrives during that catch-up**, while Recued re-reads the mailbox, instead of
  after it, which can take minutes.
- **Gmail replies join their conversation.** A reply you send from Recued, or save as a draft in
  your Gmail mailbox, lands in the conversation it answers; Gmail had filed it as one of its own.
  "Save" says plainly when your mailbox cannot keep a copy.
- **Calendar Invites on an Outlook calendar keeps one event per invite.** Each update or
  cancellation of an invite added another event. The pack needs no update.
- **A calendar file in a watched folder is a calendar file**, so a recipe waiting for one from a
  folder runs.
- **A Mac server with watched folders starts sooner.** Each folder waits at most 30 seconds for
  macOS to start watching it, where a busy Mac could take minutes, then catches up on what changed
  meanwhile. A folder still not watched after 10 minutes shows as unavailable, and Re-sync tries
  again.
- **A file sent through a drop link is kept until it reaches Data → Files.** A backup could leave
  out a drop's file Recued had not read yet, or one whose link saves no file, and a clean-up when
  space ran short could delete it; both keep it now.
- **Clearing run history frees all of it.** Deleting old runs, by hand or on schedule, left behind
  each run's record of its changes; it now goes with the run, except where Recued may still need
  it, such as a change still pending or in doubt. A run waiting for an answer from someone else's
  Recued stays, as one waiting for yours does.
- **Maintenance lists your mailboxes, calendars and watched folders.** Settings → Server →
  Maintenance and the server's status never showed the storage each one uses; they do now.
- **A file Chat cannot take says why**, such as "Not enough room on your server's disk" or "Too
  large to upload", instead of a code.

## 26.11.26 — 2026-11-26

136 commits since 26.11.22.

The web app has a desktop layout for nearly every screen, and the pages your visitors open are laid
out for wide screens too. Recued can watch an email you sent and, when nobody replies, save a
follow-up draft for you to review. Search finds runs, settings, connections, saved views and reply
watches, and lets you step through what it found. Opening and reading web pages no longer ask, and
with Browser Bridge 0.0.15 your AI can do and read more in them. Updates after this one finish on a
slow connection.

### Before you update

- **Update Recued before installing or updating Browser Toolkit.** Its new version needs this
  release; an older server refuses it and keeps the version it has.
- **Update Recued before updating Receipts.** Its new version leaves each refund for you to confirm
  with "Review statement credits", which needs this release.
- **Some browser improvements need Browser Bridge 0.0.15**, which is being submitted to the Chrome
  Web Store. They include double-clicking, pasting, dragging, choosing several files at once or
  dropping them on a page, scrolling sideways, moving a video or audio player to a time, waiting for
  a file a page prepares, collecting a table that loads as you scroll, and the fuller page reading
  below. Until your Bridge updates, steps that need them say to update it, and everything else
  works as before. Publishing Recued does not update your installed Bridge.
- **On a slow connection, this update can still stop after 10 minutes.** Your current server
  downloads it with its old 10-minute limit, and so does `recued update apply`. If "Updating…"
  turns back into "Update to 26.11.26" after about 10 minutes, update over a faster connection.
  Updates after this one allow a slow download up to 6 hours.
- **The hosted app's new controls need this release.** On an older server, reply watches, statement
  credits, customer watches and the Focus block preview cannot be used until you update it, and
  Search cannot look through your runs.

### Added

- **A desktop layout for nearly every screen.** In a window at least 1,280 pixels wide, used with a
  mouse or trackpad, lists keep what you open beside them. Mail has a reading pane; Contacts, Files,
  Logs, Records, Memory and Installed recipes preview the row you pick; and Tasks, Notes,
  Commitments, Bookings, Reminders, Form responses and Mail facts open beside their lists. A project
  keeps its tasks in view, Calendar shows the chosen day beside the month, Today keeps due reminders
  and ready drafts in a column of their own, Chat fills the window's height, and Back returns you to
  the same row with your filters.
- **Desktop workspaces across the app.** Yours gives Assets, Pursuits, Occasions and Episodes a list
  with a preview, and Proposals and Due a queue. Automation shows Schedules, Triggers and Auto-run
  with their details beside the list and groups Coming up as an agenda. Connections does the same
  for mailboxes, calendars, file sources, Apps & APIs and Webhooks, and Contracts for each kind of
  contract, with Connect, Ops sections you can jump to, Permission tests, app approvals, "Rules for
  every contract" and a new contract beside the list. Approvals is a queue you move through with
  the arrow keys. Set up, Stats, Kitchen, Packs, Recipes, Settings, Active Logs and writing an email
  have wide layouts too, and a switcher moves between your saved views.
- **Pin the navigation.** In a window at least 1,536 pixels wide, "Pin navigation" keeps the menu
  beside every page, and on a desktop "Collapse collections" folds Data's list of collections away
  to make room.
- **Your visitors' pages on wide screens.** Reception's public pages for booking, rescheduling,
  intake forms, uploads, sign-offs, request status and receipts, its landing page, and the page
  where a customer claims the access you issued them are laid out for desktop. A closed link now
  shows "This link is unavailable" and tells the visitor to ask you for a new one. In the app,
  "View as visitor" sits beside a page's sharing details.
- **Follow up when nobody replies.** Open a sent email in Data → Mail and choose "Follow up if no
  reply" with a time to check. If nobody you wrote to has replied by then, Recued saves a short
  follow-up draft in that conversation for you to review and send; it never sends it itself. A
  reply, or a newer email from you, ends the watch, and "Open received reply" opens that reply. An
  automatic reply such as an out-of-office does not end it, and anything Recued cannot be sure of
  waits for you. "Waiting for" can name one recipient instead of anyone on To or Cc, you can change
  the check time or snooze a ready follow-up, and "Reply watches" lists them all.
- **Watch for a reply as you send.** When you write an email in the app, "Watch for a reply" starts
  a watch once it is sent, checking after 1 hour, 1 day, 2 days or 1 week, and works with a
  scheduled send too. You are told when a follow-up draft is ready and, with "Notify me when a reply
  arrives", when someone replies; neither notice names the email's subject, recipients or text.
  Today lists due checks, ready drafts and watches that need you, and Search everything finds them.
- **Schedule a follow-up unless they reply first.** Scheduling a follow-up draft offers "Skip if
  they've replied": a reply from a recipient before the send time skips the send, and an unclear
  conversation holds it for you to review.
- **Keep a task with the email you are waiting on.** A reply watch can link one of your tasks, or
  create one for it, and the task shows how the watch stands. A reply never completes the task;
  that stays your choice. "Keep tracking this task", when you send or schedule the follow-up, moves
  the link to its new watch once Recued finds the email in Sent.
- **Emails that could not be delivered.** When your mailbox gets a report that a watched email
  could not be delivered to a recipient for good, the watch shows "Delivery failed for" that
  address, the reported reason and "Open delivery report", and stops preparing a follow-up. "Draft
  replacement" copies the email as plain text, with its attachments, to that recipient alone, so
  you can correct the address and send or schedule it. A report counts only when it names that
  exact email; anything less certain waits for you.
- **Search finds runs, settings, connections and saved views.** In Search everything, Runs finds
  history by recipe name, recipe ID or run ID, filtered by outcome, such as Failed, Partial result,
  Needs checking or Awaiting approval, and by start time in the last 24 hours, 7 days or 30 days; a
  saved view keeps the filters. Settings finds a setting by name and opens its panel, Connections
  shows each account and API connection with its health, and Saved views finds your saved views.
- **Review what Search found, one at a time.** "Review matching runs" steps through them with
  "Previous matching run" and "Next matching run", loading older ones as you go, and reruns
  nothing. A pending decision opened from Search offers "Next matching decision".
- **Watch for a customer coming back.** A decision from Decision Log, in Data → Records, offers
  "Watch customer reengagement": link it to a customer account synced from HubSpot or Salesforce,
  and when that customer emails again after at least 60 quiet days, the decision returns to Today
  under "Customer decisions to review" with its original rationale.
- **Confirm a refund from your bank statement.** A refund commitment from Receipts offers "Review
  statement credits": choose the credits that posted for that order from a statement you brought in
  with Bank statement import, and the commitment shows what was expected, what you confirmed and
  what is still outstanding.
- **Try Focus block proposer from Set up.** Set up shows a worked example of a meeting-heavy day,
  then "Use my calendar" previews tomorrow's focus blocks from one of your calendars without
  changing anything, and "Set up a recurring run" schedules it. It needs Daily Ops.
- **Add Yours assets to a chat message.** "Add records" finds your Yours assets by name. The message
  calls each one "Selected asset", so its name stays out of the message, and your AI reads the
  asset itself.
- **More your AI can do in web pages, with Browser Bridge 0.0.15.** It can double-click, paste text
  into a field, drag an item onto another, choose several files at once or drop them on an upload
  area, scroll left and right, and move a video or audio player to a time. After a click it can
  wait for a file the page prepares, such as an export, and keep up to 20 of them among your files,
  2.5 MB together, to upload elsewhere. Each asks as typing and clicks do, naming what moves and
  which files go.
- **Pages read more fully, with Browser Bridge 0.0.15.** Reads show the current step of a
  multi-step page, which item has keyboard focus, how a table is sorted, a field's validation
  message, the text selected in a field, a video's captions, meters and sliders, the labels of icons
  and drawings, list numbers, items in the order they appear on screen, and frames inside frames.
  Keys act as they do for you: Escape clears a search box, Tab follows the page's order, Home and
  End move through text, with Shift to select, arrows step number fields and sliders, and Control+Z
  or Command+Z undoes typing. Asked for a whole table that loads as you scroll, your chat keeps
  scrolling until it has every row, or stops with the rows it could confirm.
- **Allow an AI app on a site until its job ends.** When an AI app types, clicks or sends on a site
  during a job it started, the ask offers "Allow on <site> until this job ends". That kind of change
  on that site then runs without asking until the app ends the job, or an hour after it began.
  Uploads, other sites and other kinds of change still ask, and Contracts lists the pass as "For one
  job of this app".

### Changed

- **Opening and reading web pages no longer ask.** For your chat, AI apps and recipes, opening a
  page, reading it, going to another address in a tab and turning a list's pages by its Next link
  are reads, as other reads are, so a recipe that only reads pages raises no question before it
  runs. A page that does something just by being visited can now be opened without asking. Typing,
  clicks, keys, sent forms, uploads, Back, reloading and closing a tab still ask unless you allowed
  them on that site, and the Bridge still acts only on sites you allowed it on. "Try it" in Kitchen
  now asks before changes only.
- **A task or note you pick is the one your chat works with.** When you add one with "Add records",
  another record of the same title is no longer marked as unclear, which made those replies slower.
  It is still considered when your words name a person or place on it.
- **AI apps and your chat no longer pass credentials to a recipe they run.** Running a recipe
  offered a place for keys and tokens, which put them in the AI's own record of the conversation.
  Credentials stay in your connections, and a run that sends them anyway is refused before it
  starts, without repeating them.
- **Receipts confirms refunds from your statement.** "Refunds to watch for" still adds a commitment
  when an email says an order was cancelled, but an email saying the refund was issued no longer
  marks it done. Confirm the refund with "Review statement credits", then choose "Mark fulfilled".
- **When several tabs show the same address,** your AI looks at each and uses the one you meant,
  instead of the first it finds.
- **"Download a file from a web address" gives up on a silent site after 20 seconds** instead of
  waiting 2 minutes, and says the site sent nothing for 20 seconds.
- **Long dialogs keep their buttons in view.** On short screens, the Run a Recipe dialog, with its
  Schedule and Trigger tabs, and long editors such as New contact scroll as one body, with Cancel
  and the main button always showing. On a phone, Search shows its first matches on the first
  screen, Back keeps your query, type and place, and Today lists overdue and due-today work before
  reminders.

### Fixed

- **Updates on a slow connection finish.** A release download now stops only when nothing arrives
  for a minute, or after 6 hours, instead of after 10 minutes in all. When an update fails before
  the restart, Settings → Updates says your server is still on its version and the update did not
  take effect, and why, such as a download that stalled or was too slow.
- **AI apps on a contract's key can start and end a job.** When its contract switches on a browser
  tool, an AI app connected with that contract's key can start and end a job, so its work in your
  browser can become a recipe draft; both were refused before. The contract's Ops and Recipes tabs
  say so.
- **Saving a large file from a web page waits while it is still arriving.** Your server keeps
  downloading for up to 2 minutes, giving up after 20 seconds with nothing new, instead of stopping
  at 1 minute. When it cannot, the message says why, rather than only that the file was too large
  for the Browser Bridge.
- **Browser Toolkit installed from the Marketplace works fully in your chat.** Its tools were
  described to your chat less fully than they should be, so steps that pick out part of a page or
  filter what it read could be refused as not coming from your words.
- **Asking your chat to answer in JSON works.** An answer the AI writes as JSON is delivered as text
  instead of failing.
- **Chat's "Choose from Files" keeps Attach and Cancel in view**, however long the list.

## 26.11.22 — 2026-11-22

Webhooks hold through restarts, long runs and failures, and a message that could not reach its
recipe waits for you to try it again or close it. Work your chat did in web pages can become a
recipe that you try before you keep it. A calendar event can become an occasion, and an occasion
can keep its own event in your calendar. Your chat asks once for several changes of one kind, and
can suggest letting a request you repeat run without asking. A Body takes Oura and more of Apple
Health, a Set up page shows what is missing, and the web app keeps unfinished work and finds more.

### Before you update

- **Update Recued before installing or updating Browser Toolkit.** Its new version needs this
  release; an older server refuses it and keeps the version it has.
- **Some browser improvements need Browser Bridge 0.0.14**, which is being submitted to the Chrome
  Web Store. They include reads that wait for the page to stop changing; reading a dialog, or
  something covering the page, that the page marks hidden while it sits on top; finding an
  element by the card or row it sits in; waits of up to 30 seconds; the pair form asking for the
  browser's name; and the Keep signed in changes below. Until your Bridge updates, those steps
  say to update it or work as before. Publishing Recued does not update your installed Bridge.
- **Passwords and PINs you let Recued remember are asked for once more.** They are now kept for
  each browser, so the ones remembered before this update are forgotten, and each sign-in step
  asks again the next time it runs.
- **Update these packs in order.** Body signals before Body signals from Apple Health and Body
  signals from Oura, and Billable Hours before Invoice Book: the second of each pair writes rows
  at a newer version of the first.
- **Then bring each Body up to date.** In Yours → Proposals, accept the Body's preset update, and
  choose "Set up the summary" on the Body's page if it asks. Add the new Apple Health readings to
  your Shortcut only after that, and have it send a weight only on the day it was taken.
- **Your day and Your week now arrive when they are ready.** The time you set is when Recued
  starts preparing the message. With AI suggestions on, it arrives once they are ready, usually
  within a minute or two, with the suggestions inside. To have it by a particular time, set it a
  little earlier.
- **The hosted app's new controls need this release.** On an older server some do not appear,
  such as a calendar event's Occasion tick, and others say to update your server, such as
  searching bookings or reminder history.

### Added

- **Turn your chat's work in web pages into a recipe.** A chat answer whose request worked in web
  pages offers "Make a recipe" for an hour, and the draft opens in Kitchen with notes. What you
  typed in your request becomes a setting asked at each run, a date such as tomorrow's is worked
  out again at each run, page turns become a loop of up to 20 pages, and AI steps appear only
  where the job used judgement, such as picking from a list or writing text. Passwords you typed
  are never kept in it. An AI app can ask for a draft of a job it did, which asks you first.
- **Try a draft, and carry on in Chat.** "Try it" in Kitchen runs a draft as a trial that asks
  before each change ("Do it" or "Stop the trial") and ends with "It worked." or "It stopped.";
  a trial that worked can be kept as the recipe's test. When a page shows something such a
  recipe has not met, the run stops and you are told. "Open it to carry on in Chat." opens its
  chat with a drafted message, and "Make a recipe" there adds the new path to the same recipe.
- **One question before a recipe runs.** When your chat or an AI app starts a recipe that would
  stop to ask, Recued asks once, before the first step: "Run “…”?" names who is asking and what
  would run without asking. Answer "Yes, this time", "Always, for this recipe", "Ask me at each
  step" or "No". "Stop allowing" ends what your chats, or one AI app, may run that way, from the
  run in Logs, its line in the chat, or "Recipes that run without asking" in Contracts.
- **Name your browsers.** Renaming a paired browser on Devices renames it everywhere, and with
  Bridge 0.0.14 the pair form asks for its name. A recipe made from browser work has a setting
  for each browser it uses, chosen from your paired browsers. A run whose browser is not
  connected, not allowed on that site or too old is refused before it starts, and the run dialog
  offers another. An "Always" for such a recipe covers only the browser it was given in.
- **"Allow in this chat."** Any change your chat asks about offers "Allow in this chat": your
  chat then makes that kind of change without asking, in that conversation, for an hour and up
  to 100 times. Your AI decides what each one says and whom it is for, and the request says so.
  It replaces "Allow this session" in your chats, Telegram and Slack included; AI apps, forms
  and scheduled runs keep "Allow this session".
- **One approval for several changes of one kind.** When your AI makes several changes of the
  same kind together, such as an email to each guest, you are asked once, and the approval lists
  each one with its values. An AI app's batch of the same action lists each one's values too.
- **Requests you repeat.** When you ask your chats the same thing on three days within a month
  and approve what it does each time, Recued suggests letting it run without asking. Contracts
  lists these requests in your words, with what each does and whom it reaches: accept one for the
  days and times you choose, dismiss it, or end it, and Live control shows the uses left. A
  delete is suggested only after five such days, on its own. Undoing a change a rule made ends
  the rule.
- **Undo after you approve.** A change Recued can undo keeps its Undo when your chat made it with
  your approval, or when a permission or rule let it through: on its line in the chat ("Review
  undo") or in Logs. Undo asks "Undo this change?" first and says whether it worked.
- **Messages that did not reach their recipes.** Settings → Connections → Webhooks lists each
  webhook message whose recipe could not run it, such as after every retry failed, including any
  left stuck before this release. Try one again or close it with a reason; "Show the closed ones"
  says when, by whom and why. They no longer count against the intake limit, and up to 1,000 are
  kept before the oldest is closed.
- **Webhook health you can act on.** A webhook that refuses every message no longer reads
  healthy: after three refusals since its last verified message, its card says how many, since
  when and what to do. For a Telegram or GitHub webhook Recued set up, Recued sets it up again
  with the secret it holds, at most once an hour. An endpoint an edit or move left at the other
  service is removed when it lands; one Recued cannot remove is listed on the card, and "I
  removed it" clears it.
- **Choose which recipes a webhook may start.** A webhook's card lists "Recipes it starts". With
  several, each recipe has its own switch; with one, the webhook's switch decides. A closed
  recipe's messages wait to be tried again, and opening it runs none of them. A pack update never
  opens one you closed or closes one you opened, and an update from another publisher asks you.
- **Type a webhook's event names.** Making a webhook offers "Another event at the service" beside
  the known events, checked against that service's own naming. "Change the events it takes"
  edits them later and marks a name the service never sends.
- **Occasions that repeat when the last one says.** An occasion can be once, every year, or "When
  the last one says": after each visit Recued asks "When is the next one?" in Today, Yours and
  your messages. It can have a time of day and an alert minutes before. Each is "Private" or
  "Shown by name" in its reminders, the Agenda, Coming up and what your AI reads, and an event
  your own calendar marks private stays private in Recued. Your AI can add, find and change
  occasions.
- **An occasion's own calendar event.** Choose one calendar on Yours → Occasions, and an occasion
  marked "In my calendar" keeps its own event there, private and alerted as the occasion is. Move
  the event on your phone and the occasion follows; delete it there and the occasion stays in
  Recued only. Today shows the two as one line.
- **Turn a calendar event into an occasion.** An event in Data → Calendar offers "Occasion": tick
  it to make an occasion that holds the event, or to make it the next visit of one waiting for
  its date. Recued never does this by itself and never changes that event. A booking made from
  the same emailed invite joins it, as one line in Today.
- **Oura, and more of Apple Health, in a Body.** The new Body signals from Oura pack pulls a
  ring's readings each morning through your own Oura developer app, once you switch on "Pull Oura
  readings" for a Body. "Connect Apple Health" on a Body's page makes the webhook for your
  Shortcut, which can now send 27 readings, such as height, body fat, blood pressure and blood
  sugar, and measurements sent late still reach the Body. Adding a Body sets up its summary, and
  a watch or ring that has not synced for two days asks you to check it is charged and synced.
- **Ask with the numbers, goals and ranges.** "Ask with the numbers" on a Body's page sends the
  readings you pick to Chat with what you want, such as "Suggest a workout", and asks only for
  what the Body lacks; it sends an age, never a birth date. "Set a goal" keeps a weight, body fat
  or waist goal as a pursuit, and "Set your range" shows a reading outside it on Today, without
  the number. Readings read in words, with a 30-day line, their usual, trend and average, and BMI.
- **A Set up page, and next steps under answers.** "Set up" shows what is connected, what is
  still empty and what each pack needs. When chat finds nothing to work on, its answer offers the
  next step, such as "Connect your mail", "Add a Passport" or "Add a Body", and "Ask again" once
  it is done. "Not now" hides a hint for 30 days, and "Back to chat" brings you back.
- **See what takes space.** Settings → Server → Storage lists your data by kind, with its size,
  oldest item and last 30 days, and the database's free space. "Delete older than…" removes old
  records, run history or reading history after a preview and an export; nothing deletes on its
  own.
- **Add records to a chat message.** "Add records" attaches contacts, tasks, notes, emails and
  calendar events to a message, and the first three emails and events are read before the AI
  starts. Pasting a record's link offers "Attach record". "Chat about this" on an email in Data →
  Mail opens a new chat with it added, and a contact you pick is the one your AI uses, even
  beside someone with the same name.
- **Search finds more.** Search everything finds chat messages, saved mail drafts, reminders and
  their history, bookings and decisions waiting for you, and filters by type. A result opens at
  the matching text, and search keeps your recent searches, recently opened records and pinned
  ones.
- **Links between your records.** While you write a note or task, insert a link to a task, note,
  contact, email or event, previewing it first. "Linked from" shows what links to a record, and
  you can copy a link to any of them.
- **Find and act in what you read.** Find text in an email, note, task, PDF or spreadsheet, and go
  to a page or a cell. Select text in an email or note to make a task, ask about it or save it to
  a note. Notes show their formatting, with an outline of their headings.
- **Unfinished work is kept.** Mail, notes, tasks, projects, events, reminders and scheduled
  prompts you have not saved survive a reload in that browser tab, ready to resume, and a save
  whose answer was lost is checked rather than sent twice.
- **Calendar.** A Month view, and search by title or place. "Find a time" suggests free times
  while you plan an event, and "Find another time" moves one. Duplicate an event, make one from
  an email or a task, join its meeting, and make a follow-up task or a note from it.
- **Tasks and projects.** Tasks show what blocks them, in Tasks and Today, and take their project,
  contact and dependencies by name. Change several at once: priority, deadlines (previewed
  first), project or contact. A project lists what needs attention and can draft a status email.
- **Reminders.** Today lists one-off reminders with "In 15 minutes", "In 1 hour" and "Tomorrow at
  9am". "Remind me about this" links a reminder to a task or commitment, an email can have its
  own reminders, and you can move or cancel several after reviewing them.
- **Scheduled prompts.** Run one every month or on selected weekdays, pause it until a time, or
  skip its next run and undo that before it is due. "Recent runs" opens each run's conversation,
  several prompts can be paused or resumed together, and search finds them by title, time or
  time zone.
- **Contacts, mail, commitments and bookings.** "New contact" takes a name alone, and a contact
  offers "Call", "Draft email", "View activity" and "Download contact (.vcf)". The inbox filters
  by unread, starred, received or sent, and "Tidy mail together" marks or stars several. A
  commitment can draft a follow-up email, and a booking opens its customer and history.
- **Sign-in codes from Telegram or Slack.** When a browser step asks for a sign-in code, you can
  send it from Telegram or Slack as a message on its own. It goes only to that step and is kept
  nowhere; Telegram deletes your message, and Slack asks you to. Passwords and PINs are never
  taken this way.
- **Tell a booking's visitor about a change.** Reception — Scheduling adds a recipe your chat can
  use to send your message to a booking's visitor once you approve it, and a booking your chat
  changes says the visitor was not told.
- **AI apps can do more.** An AI app can give a task's due date as a day, or a day and time on
  your clock, and can add or change occasions once you turn on "Add an occasion" or "Change an
  occasion".
- **See how each AI model's last call went.** Each card in Settings → AI / Models shows how its
  last call ended and which model answered. Chat says when the provider does not have the model
  you chose, or when a model used its whole output allowance before answering. First-run setup
  tests the model and key before saving them.
- **More from Browser Toolkit.** Your AI can list your paired browsers and read tabs across them,
  collect a list across a site's pages in one go, read a PDF it opens with a click, and read a
  page's dropdowns, checkboxes and radio buttons with their state.
- **Keep signed in, with Bridge 0.0.14.** It keeps the session in each tab of a site, such as two
  Gmail accounts, and keeps Chrome from putting a listed site's tabs to sleep. It says when a site
  signed you out anyway, and how long after you signed in, and when a site ends every sign-in
  after a set time, which no refresh helps. It leaves Chrome Web Store pages alone, never reloads
  a page it cannot check for something typed, and removing a site leaves an Undo.

### Changed

- **Webhook runs hold through restarts, long runs and retries.** A recipe a webhook starts runs as
  long as it needs instead of 10 seconds. Each recipe takes its messages one at a time, in order,
  and one waiting to retry or for your approval lets later ones go first. A failed run is retried
  over about an hour instead of two minutes. A run a restart interrupts runs again after it, and
  an approved run finishes without repeating its approved step. When Recued cannot tell whether
  a step went through, the message waits for you, and trying it again carries on from that step.
- **Saving or updating a recipe keeps its webhook messages.** A save that reads no more than
  before keeps waiting and failed messages for the saved version; any other save, an uninstall or
  a retire closes them with a record of why. Saving a recipe whose webhook is on asks "Keep it on
  for the version you save?" and says what the new version could do that the old one could not.
- **A trigger's "Always allow" covers the whole recipe.** For a webhook, schedule, event trigger,
  auto-run or form, it now lets every change of that recipe version run without asking, with no
  count, and says what still asks: deletes, reviews and anything set to ask every time.
  Permissions you gave before stay as they were.
- **In your chat, every change follows its own setting.** A change set to ask now asks in your
  chat too, such as updating a HubSpot record, writing a file or marking mail read; before, your
  chat ran them at once. A recipe you run yourself from the app no longer stops to ask before it
  sends or clicks.
- **One morning message, with its suggestions inside.** AI suggestions no longer arrive as a
  second message after Your day or Your week. If they cannot be made, the message says why, and
  suggestions that finish later are in Today. Suggested times fit around your day's events.
- **Today shows how your morning message went.** Under Last sent, the Daily and Weekly cards say
  how long after it started preparing the message went and whether its AI suggestions were
  included, so you can set "Starts preparing at" to suit you. Today also lists every condition
  that holds.
- **Close the day in one approval.** Your AI asks about what your reply left out, then records the
  day and ticks off the tasks you did in one approval; a newer record of the day replaces one
  still waiting. "Let's wrap up yesterday" closes a day without its notice, a reply to the day's
  email closes it too, and a late close counts tasks done on their day. In the app, the day's
  messages and Close the day share one "Your day" conversation.
- **Approvals and notices in plain words.** On Telegram, Slack and email an approval says what is
  asked, such as "Your Telegram chat wants to tick off 2 tasks", with no tool names, and ends with
  how it was answered. Notices start with their title, and a sign-in alert says "Recued can't
  sign in to" the account and how to fix it. In the app, a change to review reads field by field
  ("Title: Team sync → Team meeting") in your time zone, and chat lines, Live control and
  Contracts name each action and recipe as you know them.
- **Longer chat turns, and Continue.** Past 10 rounds, a turn earns another each time it reaches a
  new page or makes a new call, up to 20. A turn that stops at its limit names the pages it
  reached, and Continue under it carries on.
- **A quick follow-up no longer waits** about 30 seconds for the previous reply's summary, and a
  reply goes out before its summary is written.
- **Your chat is careful with changes it cannot confirm.** An answer says when an action ended in
  an error without confirming it happened, and the same change is not proposed again until the
  record has been checked. After you decline a change, "Continue." does not bring it back. An
  answer that says something is missing without having looked says "This answer was not checked
  with a tool."
- **A Body's numbers stay out of your AI's general reads.** Chats and AI apps see a Body's
  readings and states by name only. "Body numbers in your chats", on any Body's page, sets
  whether your chats may read the values: "Off", "Ask" (the default) or "Allow". AI apps always
  ask. A weight or height you type is kept until a newer reading replaces it.
- **Browser reading copes with covers and ads.** A page under a full-screen ad reads as covered,
  with how to close it; a page nothing could be read from says so instead of reading as empty;
  once a cover has gone, the next answer says so; and a click on a link from a page the tab has
  since left follows the link instead of failing.
- **An AI tool's switches say what they unlock.** In Contracts, each AI tool shows which switches
  every call needs, which kind of item each one covers, and "Works for:" what it can do now.
- **Codex Pack** describes Codex 0.169's change: write access no longer marks a repository as
  trusted, so one you have not trusted in Codex runs without its own settings and MCP servers.
- **Steadier screens.** Pages share one layout on phones, keep keyboard focus after slow actions,
  and offer Retry where a failed load used to look empty.

### Fixed

- **Replies after an approval arrive in Telegram, Slack and other messenger chats again.** Since
  26.8.1, when your chat in a messenger asked you to approve something and you approved it, the
  change was made but the reply that should have followed could fail to save, so it never
  arrived, even after the automatic retries. Recued now saves and sends it. If you approved
  something in a messenger and heard nothing back, the change was still made: you can see it
  where it was recorded, such as Today, Yours or Contracts.
- **A Mac server with a watched folder starts again.** Since 26.10.20 it could exit at boot
  without a word and stay down.
- **Webhooks that could not work now do.** A Telegram webhook Recued sets up can be switched on,
  and deleting the bot's connection closes it. An event name its service spells differently, such
  as `Push` on GitHub, is refused when you pick it, instead of setting up a webhook that rejects
  every message of that event; one already saved keeps working for its other events. A retired
  webhook whose clean-up failed is listed again, with "Try the clean-up again".
- **A recipe that runs another no longer fails partway** when the inner one would stop to ask.
  Your chat or AI app is asked once for both, and the question says "It also runs" the inner one.
- **Email.** Files up to 25 MB go with an email; a file over 3 MB was left out and the email sent
  without it. Subjects with characters such as "·" arrive intact from Gmail and SMTP mailboxes,
  where Recued's own notices read "Close the day Â· Sat 14 Nov".
- **Calendars.** An Outlook event made from an emailed invite matches the invite, so the same
  invite in a Google and an Outlook calendar is no longer two events. Events Recued made on a
  CalDAV calendar can be changed and removed on servers such as Radicale, which refused them as
  not writable. With only Recued's own calendar connected, chat no longer says you are free.
- **The Thinking setting reaches more models.** It now works with Claude 5.x models and with
  OpenAI's current reasoning models, and Thinking Off takes effect on them.
- **Large mailboxes load much faster**, and replacing or purging email no longer slows as the
  mailbox grows.
- **A task due "5 pm today" is due today**, and approvals show a task's due date on your clock.
- **Answers no longer call people by placeholders such as "m1".**
- **Uses left on Active passes and Contracts count down** as they are spent.
- **A reminder's Later no longer offers "Choose time" or "Choose date"**, which did nothing. In
  Yours, "Remind me again on" sets another day and time.
- **Body summaries stay right after the clocks go back**, and a baseline of 50 days or more no
  longer stops "Recovery low" and "Short sleep" being written.
- **Records packs say what they need.** A Records pack shows "Needs" and the pack it is missing,
  and Chat no longer offers to install one you already have.
- **Photo Attribution stops a scan that cannot work** instead of reporting success with nothing
  found, and says how to fix the face matcher: on macOS and Linux, run
  `pipx inject face_recognition "setuptools<81"`.
- **Approval pages opened from email or a messenger keep your edits.** Clearing the last
  checkbox no longer discards the others, Deny works with required fields empty, and a date and
  time you leave alone keeps its seconds and the right hour around a clock change.
- **Reception links refuse cleanly** when they close or reach their limit while a visitor
  submits. A one-time upload link works once, a visitor whose new time was taken gets a fresh
  choice, and a failed upload keeps what they entered.
- **AI apps stay within what you allow.** A revoked or expired contract is refused on every call,
  permissions you end stay ended even if the server stops while applying an approval, and an AI
  app on your own computer that saves a recipe saves it as yours, without hiding or overwriting
  another.
- **Kitchen keeps your recovery copy** through "Restore as draft", "Reload saved draft" and
  activation, and asks before "Restore as draft" replaces a draft never activated. A recipe saved
  without settings runs instead of failing every time.
- **Notices that an automation failed offer "Open"**, which opens the automation or the pack that
  needs fixing.
- **An approval for a step that runs a program on your server** no longer ends "on .".
- **The Browser Bridge checks more before it acts.** Cancel works at every stage; sites you never
  allow are checked before scrolling, screenshots and downloads, including where a download
  lands; uploads, downloads and tab moves it cannot confirm are reported as uncertain; and a
  control whose tooltip gains a shortcut hint is still found. Needs Browser Bridge 0.0.14.

## 26.11.9 — 2026-11-09

Approve changes ahead for scheduled and triggered work, while every proposed commitment still
waits for your review. Browser tools read pages as text, work across tabs and handle files.
Pursuits keep what you are working toward, daily and weekly streams bring your day together,
and spreadsheets open in their own viewer.

### Before you update

- **Update Recued before installing or updating Browser Toolkit or HTTP Toolkit.** Their new
  versions need this release; an older server refuses them and keeps the version it has.
- **Some browser improvements need Browser Bridge 0.0.8.** These include reading whole pages,
  frames and web components; keys, navigation, scrolling and screenshots by screen; file transfer;
  and Keep signed in. With an older Bridge, those steps say to update it or work as before.
  Publishing Recued does not update your installed Bridge.
- **The new hosted app controls need this release.** Approve-ahead controls stay hidden on an
  older server. Update your server to use the new features.

### Added

- **Approve ahead for unattended work.** A webhook, recipe schedule, event trigger, auto-run or
  public form can make changes you allow without asking each time. Its page lists what its recipe
  may do; choose the changes and how many times each run may make them. A held approval offers
  "Always allow" too. The permission lasts until you end it, and a changed recipe asks again.
- **Approve ahead for a scheduled prompt.** "Always allow for this scheduled prompt" covers the
  change on later runs, once a run, until you end it or edit the prompt. Browser actions can be
  allowed across sites, up to 100 a run, and recipes it starts can be allowed individually.
  Blocked sites, file uploads, sign-in codes and changes that always need review still ask or stop.
  Contracts lists what is happening without asking, and the run says which permission it used.
- **Allow browser actions for your conversation.** The switch below Chat's input lets your AI
  act across sites without asking each time, until you turn it off, send a message with it off,
  or eight hours pass. Blocked sites stay blocked, and uploads and sign-in secrets still ask.
- **Read and ask about web pages.** Inspect returns a compact outline with the links, fields and
  buttons your AI can use. Read the text of a web page returns paragraphs, headings and tables.
  Both can find text or a section and read on from the saved page. Ask a web page uses a separate
  model to answer from that page, with the words its answer rests on.
- **Work across tabs in one call.** Act on web pages performs up to 20 steps across tabs, reading
  as it goes and reporting each tab's results. Your AI can name controls by their text. Actions
  report what changed, and reads of several tabs run together. With Bridge 0.0.8, steps also
  navigate, go back, reload, close tabs, hover, press keys and scroll.
- **Sign in without giving your AI the secret.** A step asks you for a password, PIN or sign-in
  code in its own field, and types it into that field on that site. You can remember passwords
  and PINs for that field; codes are never remembered. Contracts lists remembered logins.
- **Files from and into web pages.** Save a linked file among your files, up to 25 MB when your
  server can fetch it publicly, or 2.5 MB through your signed-in browser with Bridge 0.0.8.
  Uploading one of your files to a form always asks first. A PDF opened in a tab is kept so your
  AI can read its text, including with the PDFToText pack.
- **HTTP Toolkit.** Get an API response, read a page's text or download a file from a public web
  address directly from your server, without a browser. Files up to 25 MB are kept among your
  files. It sends none of your credentials and refuses addresses on your private network.
- **Keep browser steps as a recipe.** When you say the browser work was right, Recued keeps its
  steps in Settings → Privacy → Learning. Make a recipe opens them in Kitchen for review and
  saving, with typed values as settings. Passwords and codes are never kept in those steps.
- **Pursuits in Yours.** Add what you are working toward, keep a dated "Where I am" note, and end
  a pursuit when you are done. Your chat can propose and update pursuits with your approval.
  Agenda suggestions consider active pursuits and the time your day leaves for them.
- **Daily and weekly streams.** Set them on Today to receive one message at each chosen time,
  with the day's reminders and their actions, optional AI suggestions and a choice to include
  private items. Close the day records what you did or skipped; Episodes groups the records by
  day, and each pursuit keeps its history. Conditions that hold until a chosen time appear at
  the top of Today.
- **Body signals.** The Body packs keep a Body in Yours and its days in Records, accept Apple
  Health webhook intake and write a summary. A baseline compares a value with its own usual.
- **Thinking per model.** Settings → AI / Models offers Provider default, Off or On for each
  slot and free-pool model. Chat's recipe AI steps prefer its chosen model, and a scheduled
  prompt can choose its own model.
- **XLSX previews.** Open an Excel workbook in the file viewer and switch between worksheets.
- **Keep signed in, with Bridge 0.0.8.** Choose sites and the days, hours and interval when the
  Bridge keeps their open tabs signed in. It leaves blocked sites alone and avoids interrupting
  your AI or a tab you are using.

### Changed

- **Every proposed commitment needs your review.** Neither a standing pre-approval nor
  "Allow this session" lets later proposals through. Quote approvals no longer offer a session
  answer that never worked there.
- **Pause is an emergency stop.** Incoming and outgoing work waits until Resume, including
  manual writes and approvals. Stored email and calendar events remain readable, and held cards
  and chats say why they are waiting.
- **Packs explain what they need.** Missing programs and sign-ins link to their setup, a pack's
  dependencies show their own state, and install explains which other packs it brings in.
  Removing a pack names what uses it; failed runs offer the setup the failing step needed.
- **Chat spends fewer rounds finding and rereading tools.** Browser tools are available while a
  Bridge is connected, named pages can be read before the first AI step, recipe results reach
  the model once, and recent results carry into later turns before they need summarizing.
- **Updates check database compatibility locally.** Starting with an update from this version,
  a server checks a release that says it needs no snapshot against what both versions create on
  empty databases. An incompatible change, or a check that cannot tell, takes the snapshot;
  insufficient disk space for it stops the update.
- **Browser Bridge source ships in this repository**, with its build included in the check
  that the published source produces the same artifacts.

### Fixed

- **Scheduled prompts wait on their continuation's approvals.** Their cards show what is held,
  Run now waits, and a later run no longer claims the previous run's approved work as its own.
- **Approving a webhook's or form's held change saves it**, and can save its permission for
  later runs too.
- **A fast, temporary AI network failure gets one retry.** Provider errors and timeouts are
  recorded beside the turn, and the next message no longer routinely waits for a closing summary.
- **Schedules handle clock changes and sleep.** A cron minute runs once across a repeated hour,
  overlapping tick or clock moved back; checks use the schedule's timezone, and auto-runs wake
  promptly after sleep. Process locks recognize a PID reused by another program.
- **Update rollback preserves the right snapshot**, including snapshots over 2 GiB, and a
  failed boot cannot restore a snapshot from an already committed release.

## 26.11.5 — 2026-11-05

Your AI can fill in and send a form on a web page with one approval, pick one of a field's
suggestions, and keep working when a page redraws its buttons; you can let it act on a site without
asking each time. After you answer an approval, a chat carries on with the tools it was using.
In Telegram, Slack and Discord, Recued's notifications arrive as notices you can reply to; a
scheduled prompt can tell you when it is done, and the Agenda can add AI suggestions. Browser
Bridge 0.0.7 opens on your approvals.

### Before you update

- **Update Recued before installing or updating Browser Toolkit.** Its new version and the new Act
  on a web page need this release. An older Recued refuses them, says to update, and installs
  nothing; the version you have keeps working.
- **Much of what is new in the Browser Toolkit needs Browser Bridge 0.0.7**, which goes to the
  Chrome Web Store with this release: sending a form, picking a suggestion, noticing a CAPTCHA,
  quoting a page's error message, clicking a button the page drew again, and answering the page a
  click loads. With an older Bridge, the AI is told to update it, or the step works as before.
- **The hosted web app's new controls need this release.** On an older server they say to update it
  or do not appear. One does neither: on an older server, the Coming up card says that Due today
  skips a day your Agenda lists, but that server still sends it.

### Added

- **Several steps on a web page with one approval.** A new Browser Toolkit recipe, Act on a web
  page, lets your AI type into fields, click, send a form and wait for something, up to 20 steps,
  approved once. The approval lists every step as the page shows it and never shows what goes into a
  password, sign-in code or card field. It stops at the first step that does not work, at a CAPTCHA
  nobody has solved, and as soon as the page shows an error message, which it quotes.
- **Pick a field's suggestion.** For a field that suggests as you type, such as a city or a contact,
  the AI names the suggestion; Recued types, clicks the one with that text and checks the field took
  it. When none or several match, it stops and lists them.
- **Allow the toolkit on a site.** An approval for typing, clicking or opening a page offers "Allow
  on <site> for this session" and "Always allow on <site>". A pass covers one site, one kind of
  action and one caller. After you approve the same kind of action on a site on three occasions in a
  month, Recued suggests always allowing it. Contracts lists passes and suggestions, where you end
  or dismiss them.
- **Disconnect a Browser Bridge from its side panel**, which also says when Chrome has its
  notifications turned off. Needs Browser Bridge 0.0.7.
- **Notices you can reply to.** When you chat with Recued on Telegram, Slack or Discord, its
  notifications there arrive as notices. Reply to one to ask about it. The app shows each as a card,
  and labels an answer Recued gave from your own records without AI.
- **Notify me when it’s done.** A scheduled prompt can send its answer to your notification channels
  each time a run finishes. Chat turns it on when you ask to be told.
- **AI suggestions for your Agenda.** After your agenda goes out, Recued's AI can look it over and
  send suggestions, such as clashes, travel time and what to prepare. A day with nothing on gets
  none, and costs no AI.
- **Birthdays from HubSpot and Salesforce** for the contacts Recued knows. A contact gets its
  birthday the next time Recued reads it from the CRM: at once for a new connection, otherwise once
  the contact next changes there.

### Changed

- **A chat carries on with the tools it was using.** After you answer an approval, the conversation
  goes straight on with the recipe tools it had found, instead of searching for them again.
- **A request waiting for your approval stops instead of retrying**, and carries on once you answer.
- **The chat looks for the Browser Toolkit** when you ask about your open tabs or a web page.
- **A click that loads a new page answers that page**, so the AI reads it without listing your tabs.
- **A click or typing that could only fail is not put to you**: the AI is told at once that the page
  changed, and reads it again.
- **The Browser Bridge's side panel opens on your approvals**, and every other section folds to one
  line that says what it holds. Needs Browser Bridge 0.0.7.
- **Someone who installs the Browser Bridge before Recued is told where to get Recued.** Needs
  Browser Bridge 0.0.7.
- **Chat schedules in your timezone** instead of asking you for one.
- **Messages about your days have clearer names.** The Digest is now Coming up, the due-day note is
  Due today and no longer repeats your Agenda, and a private item reads Reminder in Yours.
- **The Agenda puts a day's birthdays and anniversaries on one line each**, and in the app each name
  opens that person.

### Fixed

- **A button the page draws again is still clicked.** When a page rebuilds a control, such as a
  search form once you type, the Bridge finds the same one and clicks it, if the page shows exactly
  one. Needs Browser Bridge 0.0.7.
- **A Salesforce search no longer fails** when the org hides a contact's job title or birthday from
  the connected user, or its deals have no forecast amount.

## 26.11.3 — 2026-11-03

Once you approve something the AI asked for, the conversation carries on by itself with the
result, and the AI asks for one approval at a time. Memory keeps facts about people as
relationships, and your AI can add and change contacts with your approval. Data → Calendar can
delete events on Google, Outlook and CalDAV calendars and invite guests, a file opens straight
into a viewer that reads Word documents, an email lists its saved attachments, and a new Agenda
sends your day or your week. Your Browser Bridge can tell you when an approval is waiting.

### Before you update

- **Update Recued before installing or updating Browser Toolkit.** Its new version needs this
  release. An older Recued refuses it, says to update, and installs nothing; the version you have
  keeps working.
- **Some Browser Bridge improvements need a newer Bridge.** Approval notifications, notifications
  that show at all, and the Bridge asking to pair again when your server no longer accepts it, need
  Browser Bridge 0.0.6. The new
  web page recipes, and clicking and typing that work on more pages, need 0.0.5 or later.
- **The hosted web app's new controls need this release.** On an older server most of them say to
  update it or do not appear. One does neither: a relationship you add to a note in Data → Memory
  is saved without it.

### Added

- **Your chat carries on after you approve.** When you answer an approval a chat was waiting on,
  the AI sees what the action returned and takes the next step or tells you how it went, in the
  app, in a scheduled request's conversation, in Telegram or Slack, and by email. Approving
  several at once gives one reply that covers them all. In Telegram, Slack and email, the AI tells
  you to answer an approval right there.
- **One approval at a time.** While an action the AI asked for waits for your approval, it asks
  for nothing more in that reply, so a step you asked to come after another can never run before
  it, or after you said no to it. A recipe that would ask you partway through waits its turn too.
- **Approval notifications from your Browser Bridge.** Your Bridge shows a notification on your
  computer when an approval is waiting, and clicking it opens that approval. Each Bridge has its
  own Notify switch in Settings → Approval & notifications. The notification shows the approval's
  name, never its details.
- **Your LLM gateway answers after you approve.** When an app using your gateway asks for something
  that needs your approval, the request waits for your answer and says what happened. If you
  answer later, the app hears how it went the next time it writes in that conversation.
- **Memory keeps facts about people as relationships.** When an AI saves a fact about someone, such
  as "Mia is Dana's daughter", it also records the relationship from one shared list, so memory
  recognises the same fact however it is worded, in any language. A contact's page and a thing's
  page list Relationships, and your own notes can carry one; Export and Import keep it.
- **Correct a save before you approve it.** On its card in Chat you can change a memory save that
  waits for your approval: its words and its relationship. Approvals and the attention list link to
  that card with Change it in Chat.
- **Saves that repeat or contradict say so.** A save's card tells you when memory already holds the
  fact, when another save of it is still waiting, and when it contradicts a note in memory or
  another waiting save. Data → Memory marks two notes that contradict each other.
- **Your AI can add and change contacts, with your approval.** It can add a contact from an email
  address or a name alone, change a contact's details, and give a contact with no email address its
  email. Each change waits for your yes, and an AI app first needs its new Change your contacts
  switch turned on.
- **Give a contact its email address, or change it.** On its Edit form you can give a contact with
  no email address one, or change a saved address; the old one stays as the contact's second
  address. If the address belongs to another contact, Edit offers to merge the two and asks which
  details to keep.
- **Open a file straight into its viewer.** Choosing a file in Data → Files opens it in the viewer,
  whose File actions menu has Download file, File details and Origin. Word documents show their
  headings, paragraphs, lists and tables as text, and Convert for preview turns other work
  documents into text with the MarkItDown or Docling pack, if you installed one.
- **Rename, archive or restore saved files.** Manage file → Rename changes a saved file's name, and
  Saved files can archive or restore up to 100 files at once, after you review where each is used.
- **Open an email's attachments, and mark email read or starred.** An email in Data → Mail lists
  the attachments saved on your server, with Open and Download. More marks it read or unread and
  stars it, once your mailbox confirms.
- **Delete an event in Data → Calendar.** More → Delete event removes a one-time event from your
  server's own calendar, or one on Google, Outlook or a CalDAV calendar that you organize or that
  has no guests. Before you confirm, it says who is told: Google emails the guests, and Outlook
  sends them a cancellation.
- **Invite guests to a new event.** On a Google calendar or your primary Outlook calendar, New
  event can add guests, and an event's details list its guests and their replies.
- **See what else is on at that time.** While you create or edit an event, Recued lists other
  saved events that overlap it. It is only a hint, and it does not stop you saving.
- **Cancel or delete an Outlook event through Recued.** Ask chat to cancel it, or let a recipe
  delete it; Outlook sends its guests a cancellation if you organized it.
- **An Agenda: your day, or your week, in time order.** A new message, separate from the Digest,
  lists a day's events, due tasks and promises, bookings and reminders in time order, today in the
  morning or tomorrow the evening before, or once a week for the seven days ahead. Turn it on in
  Settings → Approval & notifications → Agenda.
- **Choose how far ahead the Digest looks**: today and tomorrow, or the next 3, 7 or 14 days.
- **Three new Browser Toolkit recipes.** Your AI can wait for part of a web page to show or go,
  read a table on a page as rows of text, and take a screenshot of a page once you turn on Allow
  screenshots in the Bridge's side panel. The reading recipes now re-read just the part of a page
  that changed.
- **A reminder notification opens that reminder**, where one that has not rung yet can be edited
  or cancelled.
- **Copy a whole chat answer** with its formatting and source links, with Copy answer.
- **Email a contact from their page** with Email, and **link existing tasks and notes to a
  project** with Link existing.

### Changed

- **Your AI saves lasting preferences and habits**, such as "Dana is vegetarian", but not a
  preference for one conversation, such as "keep it short today".
- **A contact with no email address shows none**, instead of a made-up placeholder address, and the
  New contact form takes one email address on its own.
- **Google tells guests when the AI or a recipe moves or cancels their event**, as it does for your
  own edits, and the approval says so.
- **A Browser Bridge click works like a person's.** Menus and buttons that open when pressed now
  open, a button something covers is not clicked and the AI is told why, and typing reaches forms
  built with React. Needs Browser Bridge 0.0.5.
- **CRM recipes no longer wait for nothing.** A recipe that creates or updates something in HubSpot
  or Salesforce is no longer held back while another approval from the same reply waits.
- **The pack check points at more mistakes where they are**, with the same messages.

### Fixed

- **An Outlook event shows the right time as soon as Recued makes or moves it.** It showed at the
  wrong hour until the next sync from Outlook, such as 8 hours early for an event in Los Angeles.
- **An event the AI adds to a Google, Outlook or CalDAV account goes on that account's main
  calendar**, and chat can find the event it needs to change.
- **An AI app's email no longer fails after you approve it.** With one mailbox that can send,
  Recued sends from it and the approval names it; with several, the app is told to ask you which.
- **Changes to HubSpot deals, companies, tasks, notes, meetings and tickets reach HubSpot**, and the
  same fix reaches every service whose actions set a field inside another.
- **Approvals are not sent twice.** An approval sent to Telegram, Slack or email is no longer sent
  again when your server restarts, unlocks, or your quiet hours end.
- **Recued tries again when no AI could answer after an approval**, a reply cut off by a restart is
  given again, and a try waiting when Recued restarts is no longer lost.
- **Notifications from your Browser Bridge show**, reminders included; Chrome had refused every one.
  Needs Browser Bridge 0.0.6.
- **One old device can no longer lock out your others.** A sign-in your server keeps refusing is
  turned away without counting against the address it came from, so behind a proxy or a tunnel
  your other devices still connect.
- **A contact's figures from your packs count all its addresses**, and a link to one of a contact's
  other addresses opens the contact.
- **The pack check names the right part of a pack that lists recipes**, and refuses an operation
  whose result path is not text; none of Recued's own packs has one.
- **Listing your recipes for an AI is quicker on a server with one connection or none.**
- **Housekeeping's Run now estimates tasks that read more than mail**, and says when a count is
  unavailable rather than showing zero.
- **Recipe pages on the marketplace show every setting's default** instead of "[object Object]".
- **Easier to tap on a phone.** Chat's Scheduled prompts toggle, Kitchen's New recipe and New pack
  links, and a calendar event's Event identifiers toggle are bigger, and Data → Tasks shows its
  first task without scrolling.

## 26.10.31 — 2026-10-31

Your AI can work in web pages through the Browser Bridge: the new Browser Toolkit pack lists your
open tabs, opens a page, reads it, and types into or clicks on it, and it asks you first before it
opens, types or clicks. In Memory, Delete erases an agent's note and Revoke marks one wrong.
Data → Search can look inside saved files, Mail has Reply all and Forward, a chat downloads as
Markdown, a project lists the commitments that block it, and a past contact merge can be separated
again. Search moves into the header, and buttons across the web app show an icon beside their name.

### Before you update

- **Update Recued before installing Browser Toolkit.** It needs this release and Browser Bridge
  0.0.4, with Allow every site chosen in the Bridge's side panel. An older Recued refuses to install
  it.

### Added

- **Browser Toolkit.** A new optional pack lets your AI list your open Chrome tabs, open a page in a
  new background tab, read a page, and type into or click on it. It works through the Browser
  Bridge, signed in as you. Opening, typing and clicking each ask you first. The ask names the
  button or field the way the page shows it, shows the whole text or address, and says a click
  cannot be undone.
- **Choose where the Browser Bridge works.** The Bridge's side panel has a new Sites section. Allow
  every site asks Chrome for access to every site, and Stop using every site takes it back. Under
  Never use these sites you can list sites the Bridge never reads or acts on, including their
  subdomains. Needs Browser Bridge 0.0.4.
- **Mark an agent's memory note wrong.** In Memory, Revoke keeps the note for you to read, but AI no
  longer treats it as true. A search that finds it is told you marked it wrong, and an agent that
  tries to save the same claim again is stopped and has to ask you. Un-revoke undoes it. When
  agents keep saving a note you delete, the Delete confirm offers Mark it wrong instead.
- **Search inside your saved files from Data → Search.** After you type a search, choose Search
  file contents to find the words inside files saved on your server. Each match shows the file name
  and a short excerpt; Open file shows the file, and Back returns to the same results. Search says
  which files it could not search and why, and it makes no AI request.
- **Search and page your saved files.** Data → Files → Saved files loads 30 files at a time with
  Load more files, where it used to stop at 100. Search file names searches the whole library,
  archived files too, and going back from a file keeps your search and place.
- **Reply all and Forward in Mail.** Reply all adds everyone the email went to, except your own
  mailbox, for you to review. Forward starts a new message quoting the complete original as plain
  text, from received or sent mail; original attachments are not added automatically. Recued checks
  the sending mailbox again before you send, schedule or save to your mailbox.
- **Download a chat as Markdown.** Export Markdown in Chat History saves the whole conversation as a
  readable file, with speakers, times, code blocks, sources and attachment names. Export JSON is
  still there.
- **See what is blocking a project.** A project's overview lists the commitments that block it,
  outstanding or all, and you can add a new one or link an existing one from there.
- **Separate contacts that were merged by mistake.** Find duplicates → Merged history lists past
  merges. Review separation shows the two people and lets you choose who keeps each connected
  record, such as a HubSpot contact. Separate contacts makes them two people again in Recued, and
  duplicate checks stop suggesting them. Records at the provider are not changed.

### Changed

- **Delete on an agent's memory note removes its text from your server.** Before, Forget only hid
  it. The row stays to show who saved it and when, and the chat it came from keeps its copy. It
  cannot be undone. Forget on a run is now called Hide from AI: it hides the run from AI apps and
  recipes, and your Logs still show it in full.
- **Chat knows what happened to a note it saved earlier.** When chat recalls an earlier memory
  save, it is told whether the note was since removed, replaced by your version or marked wrong.
  When Recued checks a save against a note you marked wrong, "named", "name", "names" and "known
  as" count the same as "called".
- **Search is in the header, and Run a recipe is in the navigation menu.** The Search your data
  button opens Search with the cursor in the box, as Cmd+/ or Ctrl+/ does; on a phone it is a
  search icon. Run a recipe is the first item when you open the menu, and Cmd+K or Ctrl+K still
  opens it from any page.
- **Buttons show an icon beside their name.** Most buttons across the web app now show a small icon,
  such as refresh, save, edit, delete or run. Names, busy messages and confirmation steps are
  unchanged, and screen readers read the same names. In the Mail reader, Refresh email is now an
  icon with a tooltip.
- **A browser step that cannot run says why**: no Bridge is connected, the Bridge is not allowed on
  the site (and how to allow it), the Bridge needs an update, or the site is on your list. A recipe
  that acts on web pages is refused before anything runs when no Bridge is connected. A step that
  reads a web page is never answered from Recued's cache, so a read after a click shows the page as
  it is now.
- **The pack check points at the mistake in an operation's input schema.** When a pack declares a
  closed input schema with a mistake, such as an unsupported keyword, a wrong type or a required
  field that is not declared, the check reports it at that exact field. The same packs are accepted
  and refused as before.
- **Update the server for the new controls.** The hosted web app needs 26.10.31 to revoke a memory
  note, to remove a note's text on Delete, to search inside files from Data → Search, to list a
  project's blocking commitments and to separate merged contacts. On an older server, Revoke and
  those places say to update it, and Delete only hides the note. Reply all and Forward appear once
  the server is updated.

### Fixed

- **Recipe steps that act on web pages run.** The server refused every such step, even with a
  Browser Bridge connected, and the Bridge from the Chrome Web Store refused every page command,
  because nothing ever gave it a site. Both now work with this release and Browser Bridge 0.0.4, on
  the sites you allow.
- **The Bridge reads and fills form fields correctly.** Reading a field returns what it holds, such
  as a list's choices or true or false for a checkbox. Password, hidden, sign-in code and card
  fields are never read. Typing into a rich-text editor works, and a fill the page did not keep
  fails instead of reporting success. Needs Browser Bridge 0.0.4.
- **An agent's memory note can no longer be edited under its name.** An edit sent to it is refused
  and points you to Replace.
- **A contact merge keeps track of where each connected record came from.** Merging contacts used
  to drop the connection a moved provider record belonged to.
- **Turning off Search document contents stops a search already running** from returning text to
  Chat or an AI app.
- **Pinned apps can be reached with the keyboard in the navigation menu**, and hidden buttons stay
  hidden: in Settings → Backup & Recovery, a recovery test shows Cancel test only while it runs, and
  Retry cleanup only while cleanup is pending.
- **Connection example appears in Exposure** once the browser has read the server's saved address,
  even if the page drew first. A commitment opened from Search has Cancel in its edit form, where it
  said Back to search.

## 26.10.30 — 2026-10-30

Create a one-off event from the calendar agenda, on this server or on a Google, Outlook or CalDAV
calendar you can write to, and edit an event on those calendars when its provider allows it.
Commitments can be filtered, searched in full and opened to read, and you can replace an agent's
memory note with your own version. Chat and AI apps can search inside saved files and
attachments, Search also finds your assets, and CSV files open as tables. An AI app that starts
Recued itself, such as one that loads it as a plugin, can use a contract key you saved for it.

### Added

- **Create calendar events.** Data → Calendar → New event makes a one-off event on this server or
  on a Google, Outlook or CalDAV calendar that Recued has checked you can write to. A provider
  event is made there first and saved only after the provider confirms it. A save that cannot be
  confirmed keeps your details, and checking it never makes a second event.
- **Edit events on Google, Outlook and CalDAV calendars** when the provider allows the change.
  The editor changes the title, location, description, start and end, and keeps guests, invitations,
  meeting links and reminders. Each save reads the event first; if it changed at the provider,
  the save is refused and your draft is kept.
- **Filter, search and read commitments.** Filter by who owes and by status, search every saved
  promise, and open one to read in full before editing. Mark fulfilled and Cancel commitment
  appear only when the source can confirm the change. Saved views keep both filters.
- **Replace an agent's memory note with your own version.** Recall then finds yours, and
  deleting yours brings the agent's back. An agent cannot undo your correction.
- **Search inside saved files and attachments.** Chat, and an AI app whose contract allows Search
  document contents, can find words inside files and return short excerpts, each with a link to
  its file. Text files are read directly; other documents need the MarkItDown or Docling pack.
  Each search says which files it could not search, and why.
- **Find assets in Search.** Data → Search lists matching assets first, and Back to search returns
  to the same results, keyboard focus and scroll.
- **Read CSV files as tables.** The file viewer pages through a CSV file 50 rows at a time,
  read-only, and Raw text shows the original. A file over the preview limits, or with broken
  quoting, opens as text.
- **Save a contract key for an AI app.** `recued mcp-key set` saves a contract key for one app or
  for every app, so an app that starts `recued --mcp` itself needs no key in its own settings. An
  app that loads Recued as a plugin, such as Codex, needs this, because a plugin cannot carry a
  key. `recued mcp-key list` and `recued mcp-key clear` show and remove saved keys. Only a key's
  id is stored, never the key.

### Changed

- **The Connect tab sets up Claude Desktop with a saved key** instead of putting the key in
  Claude Desktop's settings file. It also gives the older form for servers before 26.10.30.
- **Update and recovery messages say what is happening and what to do**: while a server update
  runs, when its result is unclear, and while a connection's key is swapped.
- **The recipe check refuses more mistakes** when a recipe is installed, updated or saved: a
  step `cache` other than `fresh`, `acceptable` or `any`, and wrong literal arguments to the CSV
  Toolkit's inspect and transform steps. Every recipe Recued publishes passes it.
- **Update the server for the new controls.** The hosted web app needs 26.10.30 to create events,
  edit provider events, replace a memory note, filter and search commitments, and preview
  `application/csv` files. On an older server, those screens say to update it.

### Fixed

- **A run you forgot stays forgotten** where an AI app or a recipe reads runs: run history and
  timelines say only when it ran, what kind of run it was and who started it. In Memory, a run
  you started offers only Forget.
- **Commitments show readable values**, such as "I owe" and "Overdue", instead of stored values
  such as `outbound` and `pending`, and a contact's name follows a contact merge.
- **A provider's reply to a calendar change is checked.** An event a provider created in another
  calendar is not saved, an Outlook update goes to the event's own calendar, and a version
  conflict reads as a changed event.

## 26.10.29 — 2026-10-29

Run a saved request once or repeatedly from Automation, move a pending one-time run to another
time, and create an alarm without a recipe. Mail can draft a new message or a reply with AI and
opens retained conversations to read. Calendar shows a week at a time, Tasks changes several
selected items together, and reminders can be created, searched and edited in Data. File results
can be downloaded from Chat, and the optional CSV Toolkit pack provides ten operations that keep
the original files unchanged.

### Added

- **Schedule a complete request.** Automation → Add schedule → Prompt saves a request in its own
  conversation, to run once or on a recurring schedule. Chat and Automation share Pause, Resume,
  Edit, Remove, Run now, timing previews and links to the last run or a waiting approval. Run now
  keeps the next scheduled time. Scheduled requests use current owner permissions and normal
  write review; they cannot create more schedules themselves.
- **A failed scheduled request raises one notice per unresolved failure episode.** Quiet hours
  defer delivery, a locked vault defers checking, and a restart does not replay a claimed notice.
  The notice links to the conversation or failed action without including the request, results
  or provider diagnostics. A later successful run clears the episode silently.
- **Move a pending one-time recipe run.** Change its future date and time, with its time zone
  shown, while keeping the recipe instance, settings and history. An execution already admitted
  cannot be moved, and a review tied to the old time is invalidated.
- **Create alarms and manage reminders.** Automation also offers Alarm, and Data → Reminders can
  create an alarm, change its wording and time together, search it, and load more waiting items.
  Retrying an unanswered creation does not make another alarm.
- **See a seven-day calendar agenda.** Move between weeks and filter calendars without losing
  the date or place when an event is opened. A source that fails does not hide the others. Eligible
  remote invitations offer a response after the calendar and invitation are verified.
- **Change selected tasks together.** Select up to 100 loaded, visible tasks to complete them,
  set a due date or clear due dates. Results distinguish confirmed changes, failures and changes
  still waiting for their source; checking an unanswered change does not repeat it blindly.
- **Restore an archived file to the library.** Chat also retains verified output files beside an
  answer, with Preview and Download available after reload. Downloads verify the complete file
  and use bounded chunks rather than one large response.
- **Work with CSV files.** The optional CSV Toolkit version 2 pack provides inspection, filtering,
  column selection, concatenation, joins, differences, aggregation, column mapping, sorting and
  deduplication. Operations save new files, preserve their sources and can pass results to another
  operation. Install the pack or individual recipes from the community catalog.

### Changed

- **Draft and reply with AI in the mail composer.** Describe the message, review the generated
  body and edit it before sending. Drafting does not send. Data → Mail opens a retained conversation
  with a desktop message index or expandable cards on a phone, and can load older messages while
  keeping the selected email and reading position.
- **Contacts share saved lookup between Data and Search.** VCF imports retain contact identifiers
  and significant dates.
- **Chat and connected AI apps show passive tool progress** while a request is being processed.
- **Update the server for the new controls.** The hosted web app needs 26.10.29 for the new
  scheduling, reminder and file methods. CSV Toolkit and Mail — Compose catalog changes require
  their pack updates; the server build does not publish the marketplace.

### Fixed

- **A provider refusal no longer makes a scheduled request look finished.** A diagnostic reply is
  retained as a failure, and deferred history cannot appear as a second notice after quiet hours.
- **Scheduled requests can read saved work and reach write review** under their current owner
  permissions, while keeping their system provenance and respecting revoked permissions.
- **Mail drafts saved before the one-address rule open, list and delete again.** Saving or sending
  still requires each recipient to have its own valid address entry.
- **An older server gets useful update guidance.** Search keeps its supported results and empty
  results can still offer the marketplace; project lists and event details explain what needs a
  server update instead of presenting an unknown-method error with an ineffective retry.
- **Temporary read failures can recover** in permission catalogs, recipe record search and saved
  view creation. Notification device lists load independently, and a failed saved draft deletion
  can be checked without deleting a replacement draft.

## 26.10.28 — 2026-10-28

Kitchen keeps what you are working on: it opens on a page of its own with New recipe, New pack and
In progress, keeps your work as you type, and lets you change a pack you made, or a copy of someone
else's, and switch a recipe to your copy with one button. An AI app can hand Kitchen a recipe or a
pack to carry on with. Search finds your tasks, notes, projects and commitments; notes, tasks and
projects open to read and edit; and an event on your Recued calendar can be edited. Chat replies
show lists and code blocks you can copy, and History loads 50 chats at a time. Mail you send no
longer takes a crafted address or a line break that adds a header, and a crafted address in mail
you receive can no longer stall the server.

### Added

- **Kitchen keeps your work in progress.** Kitchen opens on a page of its own: **New recipe**,
  **New pack**, and **In progress**, which lists everything not finished yet (a new recipe, a pack
  you are building, or source an AI app handed over) with where it started, when you last edited it
  and whether it is ready to save. A recipe is kept as you type, and changes to a recipe you already
  saved are kept the same way until you save or discard them. Once saved, it leaves Kitchen.
  Recipes → **Author in Kitchen** opens this page, and Kitchen no longer says "ingredient".
- **Change a pack you made, or tailor someone else's.** A pack you made in Kitchen has **Edit in
  Kitchen** on its page in Packs; installing the changes replaces it. Another author's pack has
  **Edit a copy in Kitchen**, which opens a copy of its operations and data fields under your own
  name; the copy installs beside the original, which keeps its updates, and the original's recipes
  stay with it. A recipe uses your copy when its own source names it, and **Use my copy** (or **Use
  the original**) switches a recipe between the two with one button; switching another author's
  recipe makes your own copy of the recipe. Each pack's page shows the name recipes use for it.
- **An AI app can hand Kitchen a recipe or a pack.** Four tools, each off until you switch it on for
  a contract, import source into Kitchen and list, read and update what that app handed over. The
  source is sent as text, unfinished is fine, and nothing is installed, run or published: you carry
  on in Kitchen, where you can also discard it. Imports and updates wait for your approval like
  other writes, and an app reaches only the drafts it handed over.
- **Edit an event on your Recued calendar.** An event's details now show its calendar and status,
  its start and end in its own time zone, its duration and its location. An event on your Recued
  calendar that is neither recurring nor cancelled can be edited: its title, location, times and
  description. A time the clocks skip is refused, a time that happens twice asks which one you mean,
  and if the event changed somewhere else meanwhile, the save is refused and your draft kept.
- **Search finds your tasks, notes, projects and commitments.** Data → Search shows them first, five
  of each, with a button for ten more, and each opens in its own reader or editor. A part of the
  search that fails is named with a retry and no longer hides the rest.
- **A project opens to an overview** of its linked tasks and notes, with its task counts, and **New
  task** and **New note** start with the project filled in.
- **Import a CSV from a pack's Records page.** A pack whose own spreadsheet import recipe is
  installed offers **Import CSV** in Data → Records. It runs that recipe with its usual approvals,
  and **Import** appears only after **Check the file**.

### Changed

- **Chat replies are formatted:** paragraphs, headings, bold, lists, inline code and code blocks, and
  each code block has **Copy**. Code always shows exactly as written.
- **History opens with your 50 most recent chats**, and **Load more** adds the next 50. Searching
  chat names and the filters still cover every saved chat.
- **A note opens to read in full**, with **Copy**, and **Edit** opens a focused editor. Its text and
  title are saved exactly as typed.
- **Today and Tomorrow move a task's due date at once**, keeping its time of day, and **Clear date**
  removes it. The task editor opens on title, notes, priority and due date. Saving a task or a note
  sends only what you changed, so a change made elsewhere to another field stays.
- **An approval names the thing an AI changes** ("Thing: Family car", not "kind: asset"), and a
  calendar, memory or schedule change that cannot work is refused before you are asked. An AI that
  may not change a value you set yourself now says why.
- **Each mail recipient needs its own entry.** A recipe or AI app that put several addresses in one
  To, Cc, Bcc or Reply-to entry is now refused. A saved email draft from an earlier release with such
  an entry, or with a recipient that is not an address, can no longer be opened, and while one
  exists, **Saved drafts** in Mail shows an error instead of the list.
- **Update Recued before using the hosted web app's new screens.** On an older server, Kitchen's **In
  progress**, Search's tasks and notes, a project's lists and event editing show the server's
  refusal, and a search that finds nothing else no longer offers the marketplace.

### Fixed

- **A crafted address can no longer stall the server.** Recued now uses nodemailer 10.0.16 for
  sending and for the mail it syncs. A received message with a long crafted From, To or Cc held the
  whole server for seconds, and no sign-in was needed to send one. A recipient longer than 320
  characters, or holding a line break or another control character, is refused before anything
  parses it. Every release up to 26.10.27 was affected.
- **A line break can no longer add a header or a blind copy to mail you send.** Through Gmail or
  SMTP, a line break in a subject or an address began a header of its own, and through Gmail a
  subject could add a blind copy. Each such value is now kept on one line. Outlook was not affected.
- **A value handed to an action arrives as written.** A `{{…}}` inside an AI app's tool arguments, or
  inside a value a recipe step hands to an action whole, was filled in from the run, including the
  server's vault store, before the action saw it.
- **Stop, Cancel and Try again stay pending through refreshes** and keep keyboard focus, and a retry
  whose reply was lost no longer queues a second run.
- **A reason you are writing in Approvals survives** list updates and a failed answer.
- **Saved views keep your keyboard place** after Cancel, Escape and Refresh.

## 26.10.27 — 2026-10-27

Paperless can keep document dates in Yours up to date: the Paperless pack links a document's date
to an item, imports it once or keeps it in sync on a schedule, and a schedule's reviewed updates can
now run without asking for 30 days. A conversation can be renamed and remembers where you were
reading, and History search shows the matching messages first. A chat turn that stops early says why
and keeps what it had written, and a provider that just failed says when to try again. An AI app
connected over HTTP hears when the tools it may use change.

### Added

- **Paperless documents in Yours.** The Paperless documents pack and its new Paperless API pack link
  the custom date field of the Paperless documents you pick to items in Yours. Find a document,
  review its date, and import it once or keep it in sync on a schedule; a new item gets an expiry
  date and its reminders. A date you entered or confirmed yourself keeps priority, and the sync
  reports it as kept instead of overwriting it. No document is downloaded and no AI runs. Both
  packs, and the Home Assistant pack, are now built into the server, so every install, npm and
  Docker included, can add them from Packs. Update Recued before the pack: on an older server, a
  scheduled sync asks for approval on every run. If you set up **Review a Paperless document date**
  on an item yourself, link the document through the pack instead; that recipe changed, so its setup
  must be reviewed again before it writes.
- **A schedule's reviewed updates can run without asking.** In Automation → Schedules, **Scheduled
  local writes** shows the local updates a schedule's recipe makes: named bookkeeping fields, and
  dates on the items it is linked to. **Allow local writes for 30 days** lets them run without an
  approval each time, up to 1,000 writes. Creating or deleting anything, any other field, and
  anything sent to another service still ask. **Take back authorization** ends it, and so does any
  change to the schedule, its recipe, its connection or the reviewed links. The Paperless sync is
  the first recipe that uses it.
- **Rename a conversation.** A conversation's menu in History has **Rename**, for a name of up to
  160 characters. Renaming changes only the name: the conversation keeps its messages, its draft and
  its place in History, and your other devices show the new name at once.
- **AI apps hear when their tools change.** When a contract switch, a pack install or a revoked
  key changes the tools an AI app may use, Recued now tells an app connected over HTTP at once,
  whichever version of MCP it speaks. Apps that act on the notice, such as Gemini CLI and
  OpenCode, pick up the new tools without reconnecting; some apps ignore it. An idle connection
  is kept open through proxies, and one key can now hold up to 16 of these connections (was 4),
  so several sessions on one key all hear the change.

### Changed

- **A long conversation keeps your reading place.** While the app is open, switching back to a
  conversation returns you to where you were reading, with your draft, and **Latest** takes you to
  the newest messages. A conversation is marked read only once its newest message is on screen.
- **History search shows the matching messages first**, with the matched words highlighted. Its
  filters start collapsed, with a summary of those in use.
- **Yours is easier to read.** An item has a compact header and shorter rows. A proposal shows
  the current and the proposed value together and names what accepting it does, rules read as
  summaries, and Automatic updates keeps the source, the approval and the status apart and appears
  only on an item with a field Home Assistant can update. An item's Files tab groups the ways to
  attach a file, Activity groups events by date, and on a touch screen the source details and the
  links in an item's relationships are as easy to tap as Yours' other controls.

### Fixed

- **A chat turn that stops early says why, and keeps what it had written.** When the AI provider
  failed, the model's reply could not be read, or the turn used its whole tool budget or reached the
  model's output limit, the saved reply was empty, or held the partial text as if it were the
  answer. It now keeps what the turn had written and says why it stopped, also when you reopen the
  conversation later.
- **A provider that just failed says when to try again.** A provider failure such as too many
  requests pauses that AI source for a while, and a message sent during the pause was told that no
  AI model was set up. Chat now says the source is paused and when to try again (the time is in
  UTC), without calling the provider again. The failure itself gives the time too when Recued knows
  it.
- **A send-only mail account no longer reads as a mailbox that has not synced.** The Digest
  listed it as needing attention every day, and the chat treated an empty mail search as
  possibly out of date because of it. Its sent copies are still searched and read.
- **A mailbox whose outgoing mail keeps failing says so again.** Since 26.10.26, a send from an
  IMAP mailbox that failed because its mail server could not be reached or refused the sign-in
  no longer counted in the mailbox's health, so the Digest did not flag it. It counts again; a
  recipient the mail server refused still does not.

## 26.10.26 — 2026-10-26

An update now goes through while an AI app is connected to Recued, and an update that did not
take effect says why and what to do next. A restart or an update stops what is still running
after a few seconds instead of waiting on it, and a pre-approved run it stopped before it sent
anything keeps its approval. A mail connection that resets no longer crashes the server.
Mailgun, Amazon SES or another SMTP service can send your mail as a send-only account. In Yours,
a reading or condition can be kept up to date from a Home Assistant device, and an item shows how
each saved reading compares with its rule's target.

### Added

- **Send-only mail accounts.** Connections → Mail → Connect mailbox → **SMTP only** connects a
  sending service such as Mailgun or Amazon SES, for the mail you write and the mail recipes send.
  Recued checks the login without sending a test email and keeps its own copy of each message the
  service accepted. A send-only account never sends approval email and is never an email chat
  mailbox.
- **Automatic updates from Home Assistant.** On an item in Yours, **Automatic updates** keeps a
  reading or condition up to date from a Home Assistant device you pick by its name: whether it is
  available, unexplained flicker, its battery, or a problem it reports, checked every 5, 15, 30 or
  60 minutes. You see a current sample before you approve, and nothing starts until you do. It
  needs version 4 of the Home Assistant pack.
- **Saved comparisons.** An item's Overview shows how each saved reading compares with its rule's
  target, such as "8.2 m below target", and says why when it cannot compare them.
- **Each source's last update.** An item's relationship view shows, for each recipe that keeps a
  reading or condition up to date, its last submission, its last accepted one, and why a
  submission was not kept, such as your own entry taking priority.
- **OpenClaw can connect to Recued.** A contract's Connect tab, and the connection example in
  Settings → Server, show the lines for OpenClaw. The key goes in `~/.openclaw/.env`, so it is
  never typed into a command or saved in OpenClaw's settings.
- **AI apps see which of Recued's tools only read.** Each read says so in the standard MCP way,
  so an app that asks before every call can run a read without asking you. A tool that changes
  something still asks you in Recued.

### Changed

- **The chat answers about rules from what Recued read.** Asked how a rule works, what keeps a
  reading up to date, or how far a reading is from its target, the chat answers with facts Recued
  looked up and worked out itself, each with its link, and reads them again before it reuses them.
- **A restart or an update stops what is still running after a few seconds.** It no longer
  waits on a recipe run, a mail sync or a slow service, and what it cuts short is picked up after
  the restart. Confirm update, and the restart in the server menu, now say so before you choose.
- **A pre-approved run a restart stopped before it sent anything keeps its approval.** It runs
  after the restart, for the same time or event. A run that sent anything is reported as before
  and never runs again on its approval.
- **An update that did not take effect says why**, such as a download whose signature did not
  check out or a new version that did not start, and says what to do next.

### Fixed

- **Blind copies stay blind.** Mail sent through an IMAP/SMTP account no longer includes its Bcc
  line in the message it hands the provider, which a provider could pass on to every recipient.
  The copy in your Sent folder still says who got a blind copy.
- **A failing AI provider no longer reads as a missing model.** When every provider the chat tried
  failed, the chat said no AI model was set up and sent you to Settings. It now says the provider
  failed, and when some tools had already run, it says so and asks you to check their results
  before trying again.
- **An AI app that stays connected no longer stops an update.** An AI app's connection never
  closed by itself, so the update gave up after a few seconds and kept the old version. A
  `recued --mcp` connection, such as Claude Desktop's, also closes for an update now; the app
  starts it again when it next needs Recued. A server on 26.10.25 or older still waits while it
  installs this release: if the update keeps coming back as available, quit the AI apps connected
  to Recued and update again.
- **A mail connection that resets no longer crashes the server**, and a mail folder it cut off
  catches up instead of staying silent until the next restart.
- **A restart no longer costs a webhook or a Records delivery an attempt.** A delivery the
  restart refused waits and runs after it, so restarts can no longer use up its retries.
- **A recipe run's MCP connections close when the run ends.** Each run that used a local MCP
  server left its program running until the server stopped.

## 26.10.25 — 2026-10-25

Your AI now keeps the things you own up to date. It adds a thing with its details and where it
is kept, records a reading such as a car's mileage, says what a thing is part of, and never
changes what you typed yourself. Search finds a thing by where it is kept, a detail or an
identifier, and by search keywords you can edit. An approval names the thing it changes, and an
AI app connected to Recued is told to check a waiting change once you have answered.

### Added

- **Search keywords for what you own.** A type of thing you own can have search keywords, and
  each thing can have more of its own, so asking the chat to plan a trip finds your passports.
  The chat can add or change a thing's extra keywords, with your approval.
- **Your AI adds a thing with its details.** It keeps what you said about it: its details, such
  as brand or size, where it is kept, and a note, with or without a type.
- **Your AI records a reading and changes what you own.** It records a reading, such as a car's
  mileage, and can rename a thing it added, change its details or say where it is kept now. It
  never changes what you typed, and Yours says which values came from a chat or an AI app.
- **Your AI says what a thing is part of**, such as the car a policy covers. The thing is then
  kept where that one is, and when that one is sold, its parts go with it.
- **An answer links the saved values it used.** When the chat answers from what Yours keeps,
  such as a passport's expiry date or a car's mileage, the Sources list under the answer shows
  each saved value, and each opens the thing in Yours.

### Changed

- **An approval names the thing it changes**, such as "Family car", instead of an id, and its
  title says what kind of change it is, such as "Tick a task off".
- **Search finds a thing by where it is kept**, by a detail such as its brand, or by an
  identifier such as a car's VIN.
- **An AI app checks a waiting change once, after you answer.** Before, an app could check it
  again and again while it waited.
- **An older contract says what its switches cannot do.** An AI app refused a tool on a contract
  made before 26.10.24 is told that switching the tool on cannot give it to that contract's key,
  and the contract's Ops tab says the same. Make a new contract to give an app another AI tool.
- **Contracts are called contracts** again, in the web app and in the server's messages.

### Fixed

- **AI apps on the newest MCP version see Recued's tools**, and MCP servers built on the
  official SDKs connect: Recued finds their tools, answers their pings, and reconnects at once
  when one restarts.
- **A change that cannot work is never put to you.** When the chat or an AI app asks for a change
  its own request cannot make, it is told why at once and can fix it.
- **Trips read right.** A trip's passport checks carry its first and last day, a trip with no
  travellers named says nothing was checked and asks who is travelling, and a booking's dates are
  given on your clock.
- **A person's name reads as their name** even when the AI writes its stand-in without the
  prefix.
- **The chat checks a saved value before it reuses it.** If you changed it since the chat read
  it, the chat reads it again and rewrites the answer, and "reread the asset" reads it again.
  The AI is told which date is which: when a reading was taken, and when it was saved.
- **One detail of a thing a search found can be looked up on its own**, instead of the AI
  being told the thing was not available.

## 26.10.24 — 2026-10-24

When your AI wants to change something, the approval now reaches you wherever
you get approvals, and the change happens as soon as you say yes. Your AI can
add a passport, a car or anything else you own, with its reminders, and finds a
person's records when you ask about them by name, every passport for a family
trip included. Email addresses and links are hidden from the AI even when they
are not in your contacts, and a reminder is now a notification you can get on
Telegram, Slack, Discord or WhatsApp.

### Before you update

- **The household only receives reminders.** A household's Telegram group gets
  each reminder as a message, and nothing sent from the group answers it. The
  join invite, the member list and join requests are gone. Ticking a task off
  on a Home Assistant list no longer marks it done in Recued: the list shows
  the tasks, and you finish them in Recued.

### Added

- **Approvals reach you everywhere.** When the chat wants to add or change a
  calendar event, update a task or stop a run, its approval reaches every place
  you get approvals: the app, your phone and your messages. Say yes in any of
  them and it happens at once, and the chat you asked in says how it went.
- **Your AI adds what you own.** Tell the chat about a passport, a visa or a car
  and it adds it, with the reminders its type keeps, as Yours does.
- **Your AI can correct or forget what it remembered.** An AI may revise or
  forget the memory entries it saved itself, and you can undo either.
- **"Did you mean" in Data → Search**, offered from the words in your own
  records. Search across everything now finds calendar events too.
- **A contact's details reach your AI.** When it reads a contact, it sees their
  phone, company, title, birthday and address, as hidden from it as every name.
- **Each agreement has its own key.** An agreement's Connect tab creates that
  agreement's key, shows it once and can turn it off, and the key can use
  exactly what the agreement switches on. An agreement made before this keeps
  its key and its key's own list.
- **Pick a Home Assistant list by name** in Reminders for shared assets.

### Changed

- **A reminder is a notification.** Reminders reach every channel whose
  notifications are on, Telegram, Slack, Discord and WhatsApp included, and
  Settings says when nothing would reach your phone.
- **Reminders have no Done button.** A reminder offers Later, Not renewing (or
  Not needed) and Stop reminding, and says where the task is finished. A
  passport is renewed by entering its new date, and Done on a passport in
  Today acknowledges its reminder.
- **Asking about someone shows their records first.** The chat finds a
  person's passport or other belongings by their name, shows them before
  anyone else's, and gives the AI every traveller's passport check for a
  family trip in one lookup.
- **Settings → Approval & notifications reads as five cards**: Channels, What
  you are notified about, Digest, Quiet hours and Household. The household
  part is Reminders for shared assets and names the assets it covers.
- **Connections reads more simply.** Adding an API connection asks first how it
  signs in, editing one reads as Connection then Sign-in, Manage
  authentication is numbered steps, saved OAuth apps stay one screen long, and
  the extra tools sit under the lists.
- **Yours → Occurrences is now Due**, and a task says its deadline in words.
- **Read-aloud replies use only a voice on this device.** The Transcription
  card says that voice notes leave your server as audio.
- **Contracts say what each switch is**, and what each AI tool needs.

### Fixed

- **Privacy.** An email address or a link, written by you or returned in an
  email or a tool's result, is replaced by a stand-in before it reaches the
  AI, even when it belongs to no contact; you still see the real one in every
  reply. A name that is one common word, such as "Will", no longer changes
  your own words, and words you typed no longer reach the AI beside the
  stand-in that hid them.
- **The AI gets dates right.** An email's date is your date, and a meeting's day
  is the right one.
- **An email the AI addresses to a person goes to their address.**
- **An approval that expired says so**, and an AI app that asks twice for the
  same change is asked about once.
- **The chat sees what you have on file** that your message names before it
  answers, and on a large or busy server too.
- **A device connecting, or an AI app's request, no longer stops the server
  for a second.** AI apps and chat-app messages wait until the server has
  started.
- **A busy server no longer loses the parts of an email** that a template
  splits into parcels or orders.
- **A Digest time inside quiet hours goes when they end.**

## 26.10.22 — 2026-10-22

The Browser Bridge from the Chrome Web Store works with your server again. On
26.10.20 and 26.10.21 it could not switch notifications on, and Settings showed
every Bridge as offline. Reminders now give their time on your clock, a meeting
that moves gets its reminder at the new time, and a workflow that stops says
why. Mailboxes and calendars catch up properly after a restart, and a public
form can sell one of your offers.

### Before you update

- **Update Recued before Quote Pipeline.** Its next version needs this
  release: on an older Recued, customer sign-off refuses it and cannot
  release a signed quote.

### Added

- **A workflow that stops says why.** Every workflow Recued ships now gives a
  reason when one of its checks stops a run, such as "Choose up to eight
  projects in Projects to examine.", where it used to say "Guard triggered".
  A workflow you write can give its own with `fail_reason`.
- **A program a pack needs says how to install it.** 123 of the 126 packs
  that run a program on your server now list the commands that install it and
  a link to its documentation, in the pack's Programs section. Recued still
  never runs them for you.
- **Sell from a public form.** With the Public Form Checkout pack, a form can
  sell one of your offers: the buyer gets a Pay button that opens your payment
  link (a Stripe payment link, for example), and the payment is matched to the
  order when Stripe reports it. Set an offer's link in Settings → Seller →
  Offers. When a form cannot start a payment, you get a notice that names the
  offer and the reason.
- **See who sent a request.** Reception → Records names each request's form,
  and Show details shows the sender's answers and email, one request at a
  time. Your AI cannot read them this way.
- **Notices you missed.** A notice that came while the app was closed, offline
  or in a background tab is shown once when you are back, and stays until you
  close it.
- **Form choices in words.** A choice on a form can show its own text, such as
  "Under 10k", and still store its code. The visitor, the Inbox and Reception
  → Records see the text. The Foundation templates label every choice; a form
  made before this keeps its codes until you make it again from the template.
- **Re-sync a mailbox**, as you can a calendar or a file account.
- **Backup checks.** Scheduled checks that download each kept S3 backup again
  and verify it, backup health in the server status, pings to a monitor you
  host elsewhere so you hear when the server goes quiet, a guided drill that
  checks the monitor alerts you, and a check after a restore that backups and
  alerts are ready again. The support Passport includes this evidence.

### Changed

- **Updates say up front when a server cannot update itself.** A server you
  started by hand cannot restart into a new version, so the Updates page now
  gives the terminal steps instead of buttons that could only be refused.
- **A restart catches mail up without starting over.** A mailbox lists only
  the days it may have missed, instead of its whole window (400 days unless you
  changed it).
- **Data → Records** shows packs and record kinds by their names, and a limit
  nobody set reads "no limit".
- **A busy page waits its turn.** The app holds calls the server cannot take
  yet instead of showing "Too many RPC calls", and says when the server stays
  busy.
- **Tool descriptions an AI reads** say "the owner" instead of a sample
  person's name.
- **`recued --mcp`** writes only JSON-RPC to standard output and reports the
  release's version.
- **Smaller downloads.** The web app in a release no longer carries its
  source map, so an install or update downloads about 18 MB of it instead of
  55 MB.
- **Settings keeps what you type.** Hostnames, certificates, time zone, quiet
  hours, notification timing and the other Settings forms keep your edits
  when a save fails and warn before you leave, a section that fails to load
  offers Retry, and keyboard focus stays where you were.
- **Logs** can copy a past run's summary, without its outputs, and clear all
  filters at once; a recipe's result links to its run in Logs.
- **Yours** reads far less from the database on large collections, with the
  same results.

### Fixed

- **The Chrome Web Store Bridge can switch notifications on again.** Settings
  → Approval & notifications read "Not set up" for a Bridge that was
  installed, paired and connected, and turning Bridge notifications on was
  refused, so a new store user could never turn them on. Reminders on the
  Bridge still need a newer Bridge, one that confirms it showed them.
- **A connected Bridge reads Online** in Settings → Approval & notifications.
- **The web app pairs in a browser that blocks device hints**, and Settings →
  Devices stays current while you revoke a device.
- **Reminders give their time on your clock.** "Starting soon", "Task due
  soon", "Promise overdue" and the rest ended in a UTC timestamp; they now say
  "3:00 PM" or "Friday 23 October at 9:00 AM". The "While you were away" card
  after quiet hours reads your clock too.
- **A meeting that moves gets its reminder again** at its new time, when the
  first one had already gone out.
- **Reception → Records and a booking's reschedule link work again.** Both
  answered that the server did not support them.
- **Calendars.** An event deleted while the server was down, or while its sync
  had expired, is now removed. Re-sync reads the calendar again, and an Outlook
  calendar no longer stops seeing new events 90 days after you added it.
- **Mail.** When an IMAP mailbox reconnects, it brings in the mail that arrived
  and drops the mail deleted while it was away. After a restart it also picks
  up flags changed on another device, such as read or starred.
- **Contacts.** A restart no longer adds to every contact's interaction count.
- **Meeting packs.** A Cal.com meeting nobody tagged with a project uses its
  attendees' projects.
- **Chat.** A record tied to a place names the place, and a place you type
  stays as typed when the chat recalls an earlier conversation.
- **Stats** breaks a measure's name between words, not inside one.

## 26.10.21 — 2026-10-21

Settings → Updates can now update a server on macOS and on Windows, and on
Windows a new version that does not start is put back, as on macOS and Linux.
A restarted server answers within seconds while its mailboxes and calendars
catch up. Backups can run on a schedule to Amazon S3, a recovery test restores
a backup and checks it, and Backup health tells you when either is overdue.
The chat answers general-knowledge questions.

### Before you update

- **Update from the terminal once on macOS and Windows.** A macOS server that
  starts by itself, or a Windows server, on 26.10.20 or older still refuses an
  update from Settings, because what fixes that comes with this release.
  Install this release from the terminal as the Updates guide shows: run
  `recued stop`, then `recued update apply`, then start the server the way it
  usually starts. After that, Settings → Updates works.
- **A scheduled backup needs this release to restore.** It uses archive format
  4, which an older server refuses. Manual backups keep their format.

### Added

- **Scheduled encrypted backups.** Settings → Backup & Recovery → Unattended
  encrypted backups copies your server to S3 each day or each week, at a time
  in UTC, and keeps 1 to 30 copies. You type the server's 24 secret words
  once. The server keeps a locked backup key that works only for these
  backups, and none of your words. Each copy is read back and checked before
  old copies are removed, and a failed backup sends an alert.
- **Recovery tests.** Test recovery downloads a verified backup again,
  restores it into a private, short-lived folder in a separate process, and
  checks the database, its boot key and every stored file it points to. It
  removes the folder, then keeps a receipt. You can cancel a test, and clean
  up after one, without the secret words.
- **Backup health.** Tells you, from saved receipts, when a verified backup is
  overdue (36 hours for a daily schedule, eight days for a weekly one) or a
  passing recovery test is (30 days), and sends an alert. You can change the
  limits.

### Changed

- **Updates on Windows.** `recued start`, which is what starting at login
  runs, now runs the server under its own supervisor (`recued supervise`).
  Settings → Updates can update it, Restart is shown, and after three failed
  starts of a new version the old one is put back. `recued stop` ends both.
- **A restart answers sooner.** The server no longer waits for every mailbox
  and calendar to catch up before it answers. A schedule that falls due as the
  server starts may run before its mailbox has caught up.
- **The chat answers general-knowledge questions**, such as a city's
  population, and says how current a figure is. A value from your own records,
  messages, files or accounts still needs a source the model can see.
- **The chat's lookup says what it left out**, for example "Shown here: 2 of
  the 5 matching items on file."
- **The Updates page says why an update did not start**, instead of saying
  that the server is busy.

### Fixed

- **Updates on macOS.** A server that starts by itself on macOS was not
  recognised as supervised, so Settings refused every update and hid Restart.
- **A place you type** reaches the model as you typed it, even when a record
  about that place is in the chat's lookup. The record's own place stays
  private.
- **A search of the wrong kind.** When the chat searched, say, notes for your
  passport and found nothing, it could say the passport was not on file. It
  is now told which kind the same words match.
- **Keyboard focus** stays in the pack removal review after Confirm.

## 26.10.20 — 2026-10-20

Recued now looks after the things you own and the dates that come round. Yours
keeps passports, policies, vehicles, devices and more, with their dates and
readings, and reminds you when one needs attention, by Telegram, Slack or
email as well as in the app. Today shows what is coming up on the day it
concerns, and a weekly overview and day-of notes bring it to you. Your
contacts' birthdays and anniversaries become yearly occasions, and the new
Travel documents pack checks passports against your trips. Connection history
can be searched, exported and compared. Approvals check what you reviewed and
read in your words, and a local change can be undone. A pack's update can wait
for its saved tests, removing a pack shows what depends on it, email chat
works with one mailbox, and backups can go to Amazon S3.

### Before you update

- **The overview and day-of notes start on their own.** Once your server runs
  past 08:00 in your time zone, outside quiet hours, it sends an overview of
  the next seven days to every notification channel you have set up, within
  minutes and whatever the weekday, and a day-of note if today has something
  new. After that the overview goes every Monday at 08:00, and a day-of note
  on a day with something new. Neither is sent when nothing changed. The first
  overview lists up to five groups and counts the rest. Settings → Approval &
  notifications → Coming up changes the day and time, turns day-of notes off,
  or turns the overview off.
- **Update Recued before you update these packs.** The new versions of
  Agreement Watch, Home Assistant, Personal CRM, Photo Attribution and Quote
  Pipeline in the marketplace need this release, as do the new Travel
  documents and Paperless-ngx evidence packs, and the recipes Draft
  introduction mail, Import the roster (CSV) and One quote. A server on
  26.10.17 or older refuses them and installs nothing.

### Added

- **Yours.** A new page, after Today in the menu, keeps what you own or look
  after: a passport, an insurance policy, a car, a boiler, a smoke alarm. An
  asset has its dates, readings, conditions, files and parts, and each fact
  says where it came from and what outranks it. Built-in classes start each
  kind with its rules, such as reminders to renew a passport six, three and
  one month before it expires. When a rule falls due, Recued opens a task, or
  sends a reminder when there is nothing to close. Cards show what is due and
  which facts are missing, with a filter for each, and Ask about this asset
  opens a chat draft about it and its documents. You can place an asset in
  Personal or Work, which decides which AI agreements can read it. Document
  numbers and similar fields are optional, and each says that AI apps you
  connect can read it as you typed it.
- **Today shows what is coming up.** Items are grouped on the day they
  concern: a trip with its travel document check, a bill or a delivery read
  from your mail, a birthday. A new Coming up group holds later items whose
  reminders have started. Each item says why it is in its group and how Recued
  knows it, and names people as your contacts do. On anything Recued worked
  out or guessed, you can answer Not now, Not this one, Never this kind or
  That's wrong, each with Undo, and Yours → Proposals lists what you hid.
  Opening a bill or a delivery from Today, or setting it aside, teaches Recued
  how to rank its kind: it suggests a change, and nothing changes until you
  accept.
- **Reminders that reach your phone.** An asset's or an occasion's reminder
  comes with buttons: Done, Later, Not needed and Stop reminding. It goes to
  the notification channels you have set up, such as Telegram, Slack or email,
  as well as to the app, and you can answer a reminder email by replying. If
  the app is the only place they can reach, Recued asks you to choose a
  messenger or email connection, and Today and Yours say so. An email
  connection with no recipient now sends your notifications to the mailbox it
  sends from, and you answer from there. In Settings → Approval &
  notifications, household items such as a boiler can go to a household
  Telegram group or appear in a Home Assistant to-do list. Answering a
  reminder that has already closed says so.
- **A weekly overview and day-of notes.** The overview lists what changed in
  the week ahead and counts the rest as Still open; a day-of note covers what
  is new today. Both open Today, and when background AI has a model, each
  group gets a one-line summary. An asset's or an occasion's reminder keeps
  its own schedule, so a reminder alone sends no day-of note.
  Settings → Approval & notifications → Coming up sets the day and time, can
  make the overview daily, shows what it last sent, and has Send now.
- **Birthdays and anniversaries.** Your contacts' birthdays and anniversaries
  become yearly occasions with their own reminders. Google Contacts sync
  brings both, Outlook sync brings birthdays, and an imported vCard or Google
  Contacts CSV brings both, including Apple's labelled anniversaries. Yearly
  events in your calendars count too. A contact's edit dialog has both dates,
  and emptying one clears it and its reminder. The import preview names any
  date it could not use, such as 4/2/1980, which reads two ways, instead of
  guessing. Yours → Occasions lists them, and an occasion's page shows its
  history and the suggestions that would change it.
- **Travel documents.** The new Travel documents pack keeps passports, ID
  cards, visas and driving licences in Yours, and checks each named
  traveller's passport dates against your booked trips, using dated Schengen
  guidance. A hotel or transport reservation becomes a trip, and Recued asks
  once who is travelling. A traveller with no passport on file is asked about
  too.
- **Close a renewal by forwarding the proof.** Forward the confirmation of a
  renewal or a service to your own +done address, and Recued proposes closing
  it, with the new expiry or service date when the email states one clearly.
  Nothing closes until you accept. An asset's page shows the address to use.
  It works with Gmail, and with an IMAP mailbox whose Sent folder Recued
  reads; it does not work with Outlook.
- **"Last time" and your episodes.** Recued can piece together what you did,
  from your records, plans that happened and other traces, and offer to repeat
  something you did last time. These offers stay off until Recued has measured
  them in private and you allow them once. Settings → Privacy → Learning has
  the switch, and people, places and dates you exclude are never brought up.
  You can correct or hide an episode where it appears, and an offer leaves
  once its date has passed.
- **Assets from your packs.** Agreement Watch keeps service contracts and
  insurance policies as assets, with the notice deadline worked out from the
  renewal date. Home Assistant keeps devices as household assets and reports
  conditions such as a light that keeps flickering; "That's expected" quiets
  one that does it on purpose. The new Paperless-ngx pack reads your Paperless
  documents and brings a changed date to the asset you choose, for you to
  confirm against its source document.
- **Check access again, for one account or many.** A finished access check
  offers to recheck the reads that failed or could not be confirmed, and
  Verify multiple accounts in Authentication repairs checks several saved
  accounts, one at a time. Authentication repairs shows the latest result for
  each account and resource. Review authentication beside a failed read opens
  its repair, and Return to saved access check brings you back afterwards.
  Compare with original check sets a recheck beside the check it repeats, and
  a saved check or comparison has a link that survives a reload.
- **Search, export and compare connection history.** Connection history can be
  searched, and filtered by event type, outcome and date. An export is
  previewed before you download it, and by default replaces account names, IDs
  and fingerprints with aliases that mean nothing outside the file. In a
  preview you can search, open any field, copy or download one record, or an
  incident with its linked repairs and checks, and copy a readable support
  timeline. Choose history JSON, or paste it, to open a saved export, and
  Compare saved snapshots shows what changed between two of them, field by
  field. Back and Forward step through linked records. Saved history opens and
  compares in your browser: nothing is imported and no provider is contacted.
- **Approvals check what you reviewed.** An approval to change an existing
  calendar event or Records row carries the version you saw, with the values
  before and after. If the event or row changes before the write, the old
  approval no longer applies, and the change needs a new review. This covers
  Recued's own calendar, Google Calendar and CalDAV, one occurrence at a time,
  and Records updates, deletions, upserts and batches, a batch being one
  review of every row it touches. Approvals given ahead of time for a later
  run work the same way.
- **Finish a run that stopped part-way.** For an approved run of calendar,
  Records or mail changes that stopped before it finished, Prepare
  continuation review in Approvals lists what completed and shows the current
  values for the rest, for a new run you approve on its own. When Recued
  cannot tell whether such a run's email went out, Verify mail outcome checks
  your provider's records for that exact send, and never sends it again. A
  local change saved just before the server stopped shows as confirmed and is
  not repeated.
- **Undo a local change.** A confirmed change to a Records row or to an event
  in Recued's own calendar offers Review undo, in Chat, Approvals or Runs, and
  Approve undo applies the reverse as a new decision. Undo is offered for up
  to 30 days, and a later edit blocks it. For a pending run that only updates
  such rows and events, Review as one atomic change set shows every change it
  would make, and Approve changes together applies all of them or none; they
  can be undone together too.
- **Pack updates checked by saved tests.** In a pack's Update dialog,
  Saved-test update protection stages the new version without installing it,
  runs each recipe's saved tests against it, and applies it only once they
  pass and you have reviewed the changes. A pack's required dependency updates
  can go with it as one change, for up to eight packs. Release history lists
  the versions applied this way, and one can be restored after its tests pass.
- **Remove a pack knowing what depends on it.** Delete on an installed pack
  first shows the packs that depend on it, and the recipes, schedules,
  automations and settings that go with it. Packs it depends on stay
  installed, and Records data is kept. A pack that provides something an
  installed pack still needs cannot be removed until that pack is.
  Packs → Installation health and repair finds what earlier installs and
  removals left behind, and cleans it up after you approve.
- **Email chat with one mailbox.** The chat mailbox can now be your own
  mailbox: write to yourself with a subject that starts with "ask:", and
  Recued answers in the same thread. With one mailbox, the "ask:" prefix
  cannot be turned off, and the rest of your mail, notes to yourself included,
  stays yours. Two mailboxes remain the recommendation, since the conversation
  is easier to read. To switch, turn email chat off and on again. A new guide,
  Chat by email, covers setting it up.
- **Backups to Amazon S3.** Settings → Backup & Recovery can send an encrypted
  backup to an Amazon S3 bucket through a saved connection. Recued reads each
  copy back to check it, keeps as many copies as you choose, from 1 to 30, and
  can prepare a restore from a checked copy. Your recovery words are used for
  that backup only and are not saved. A backup to S3 starts only when you
  start it.
- **Run a recipe on what you are looking at.** Run a Recipe fills a recipe's
  empty arguments from the item open on the page, such as a contact's email or
  a file, says where each value came from, and puts the recipes it can fill
  most first. Every value stays editable. A value from a connected service
  fills in only when Recued knows which account it came from, and that account
  is then used for the run. For recipe authors: a variable's `page_binding`
  names the page field that fills it.
- **Saved tests and reviewed releases in Kitchen.** Saved recipe tests keep
  named cases with sample inputs and pretend step results, and compare a saved
  version of a recipe with the one you are editing. Capture a run as a saved
  test turns one real run of an installed recipe into a case you review before
  it is saved. Reviewed releases keep a local recipe's draft apart from the
  version that runs until its tests pass and you review the change, and can
  bring back an earlier release as a draft.
- **Rehearse permission and automation changes.** In Contracts, Permission
  tests and reviewed grants checks a grant change for an AI app's agreement
  against examples you expect to be allowed, to ask for approval or to be
  denied, and applies it after you review it. In Automation, Rehearsal and
  reviewed activation compares a change to a trigger, a schedule or a timer
  with the current setup on example events and times, and applies it after you
  review it. Testing either one runs nothing.
- **Move packs to another account.** Connections → Apps & APIs → Reviewed
  connection replacement moves the packs and saved recipe choices you select
  from one API connection to another, after a review of everything affected,
  and can roll the move back. It copies no credentials and does not contact
  the service.

### Changed

- **Approvals in your words.** An approval now opens with the recipe's title
  ("Send a composed email" is waiting for your approval) and is titled
  "Approve: Send a composed email". The card names the action ("Send mail")
  and the mailbox it sends from by its address, writes field names as people
  do ("CC", "URL", "Contact IDs"), and gives its reason in plain words, such
  as "You set this action to ask you every time." A destructive action says it
  cannot be undone. Internal names move to a Technical line. The notice
  Reception sends when it is set to notify you, instead of asking, reads the
  same way.
- **"Allow this session" says what it allows.** It names the recipe, lists
  every input the next runs must keep, the sender and recipients first, and
  says what may change, such as the subject and text. The Approvals page shows
  this above its buttons. It used to stop after 12 lines without saying so,
  which made an email's sender and recipients look as if they could change.
  They never could.
- **Chat says where to approve, and knows your mailboxes.** When an action
  waits for your approval, Chat names each place you can answer it. After you
  approve a request you sent by email, the follow-up names the action by its
  title. Asked to send "from my Gmail", Chat picks that mailbox, and Send from
  takes a mailbox's address. Calendar search names each calendar's provider
  and account.
- **AI apps are told who can approve.** An AI app you connect whose direct
  tool call needs approval is now told that the owner of this Recued server
  can approve it in Recued, and not to retry. It used to be told to raise a
  trust setting that does not exist. A held action's reason no longer reads as
  if it were addressed to the AI app.
- **Stopping a run stops what it started.** When you stop a run, or it runs
  out of time, the stop reaches the recipes it called and waits for programs
  they started to clean up. A stopped run starts no new call to a service,
  browser action or local write, while work already under way finishes. A step
  it cut off says "The run was stopped before this step finished." instead of
  reporting a network error.
- **Cached reads follow the account.** Reads cached for a connection are kept
  apart by account: signing in as another account, or changing its
  permissions, no longer reuses reads cached under the old one. A write
  through a connection clears that account's cached reads, so the next read
  sees the change.
- **Database versions.** Recued now records its database's version and
  upgrades it step by step when the server starts. A server refuses a database
  from a newer Recued instead of opening it, and restoring an older backup
  upgrades it before it replaces your data.
- **A restore says whether it finished.** After you restore a backup, Last
  restore check in Backup & Recovery asks the server whether the restore
  completed, even if its reply was lost, and never starts the restore again by
  itself.
- **Watched folders are walked again now and then.** Each watched folder is
  checked again on the housekeeping schedule, at most every 15 minutes, hourly
  on the light preset and never when housekeeping is off, so a change its
  watch missed still lands.

### Fixed

- **Notifications go through the connection you chose.** A recipe's
  notification or approval by email, Slack or Telegram now uses the connection
  chosen for that channel in Settings → Approval & notifications, else the
  only one, else the one named after the channel, and takes an answer only
  from it. Before, it went only through a connection named email, slack or
  telegram.
- **Watched folders.** A folder moved into a watched folder has its files
  recorded, and one moved out takes its files' records with it. On macOS, a
  watched folder no longer misses files written while another folder is
  connected or removed, and closing a folder watch no longer freezes the
  server for seconds.
- **Restoring a backup.** Restoring onto a fresh server is no longer blocked
  by a setting the server writes for itself when it first starts. If the reply
  to a restore is lost during first-start setup, Recued says it cannot confirm
  the result instead of reporting success.
- **Chat.** The message box keeps its focus and what you type when a read
  finishes after Chat opens. A chat cannot be deleted while it is still
  sending or answering, Send waits while a chat is being deleted, and a voice
  note does not send itself while you confirm deleting its chat.
- **Mail facts.** A template whose patterns are plain text, such as a
  separator, no longer times out when the server is busy and loses an email's
  facts.
- **Fresh installs** no longer leave their download in your temporary folder.
- **Quiet hours.** The time fields are wide enough to show AM and PM.

## 26.10.17 — 2026-10-17

Recued now tells you when a connection's sign-in stops working, before a recipe
fails on it, and keeps a history of what went wrong and what fixed it. After a
repair, or after renewing a saved app's tokens, you can check that the
connection can read again. Voice notes and chat drafts survive interruptions.
An update asks before it installs, and `recued status` shows which version
runs.

### Added

- **Sign-in alerts.** A connection whose access is rejected raises a notice at
  once. One that Recued cannot confirm waits 15 minutes first. A saved app's
  secret warns 30 days and 7 days before its recorded date, and on the date. A
  notice names the uses that are affected and links to their repair.
- **Incident and repair history.** Manage authentication and Authentication
  repairs show a connection's history: when a problem started and was last
  seen, which uses it affected, and each repair applied. Closed incidents are
  kept for up to 90 days.
- **Check access after a repair.** After a repair, run a check that reads with
  the saved sign-in: API reads, mail and calendar, and file details. Each check
  records whether it passed, failed or could not be confirmed.
- **Check a saved app's tokens.** A saved OAuth app, or a secret you just
  rotated, can run a token-renewal check for the sign-ins that use it. A
  result links to the repair a failure needs, and to an access check.
- **The running version in `recued status`.** It shows the version the server
  is running, and says when the program on disk is newer and the server needs
  a restart.

### Changed

- **Updates ask first.** `recued update apply` asks, for example,
  "Update 26.10.16 → 26.10.17? [y/N]". Without a terminal, pass `--yes`.
  Settings → Updates offers Notify only and Off.
- **The Updates guide** covers updating from the terminal, a new version that
  does not start, and which version runs.

### Fixed

- **Voice notes in chat.** A recording recovers from an interruption, can be
  cancelled before it starts, and stays stoppable during a send. Leaving Chat
  or starting a new chat asks first while a voice note is unfinished, and a
  discarded draft stops its recording.
- **Drafts and uploads after pairing again.** Parked drafts and interrupted
  uploads come back after the web app pairs again, and a file you picked stays
  with its draft.
- **Keyboard focus** stays on the voice, discard and delete controls while chat
  redraws, and Escape closes an idle delete prompt.

## 26.10.16 — 2026-10-16

You can now chat with Recued by email: write from your own mailbox to a mailbox
Recued reads, and the answer comes back in the same thread. Your server now
rings reminders at their time. Reception keeps a customer's payments, credits
and refunds, with corrections, statements and customer accounts. A connection
can change how it signs in, or what it may do, and keep its name, data and
sync.

⚠ Update Recued before you update the Invoice Book pack. Then update Personal
Organizer Foundation in Packs: until you do, a reminder you set rings only after
the server next restarts.

⚠ An Outlook mailbox that was allowed to send but has no Mail.ReadWrite
permission now shows that it cannot send. Its emails were already being
refused. Reconnect it, or change its permissions in Manage authentication.

### Added

- **Chat by email.** In Settings → Email chat, choose a connected mailbox for
  chat and the mailboxes you send from, then choose Check and turn on. Email the
  chat mailbox with a subject that starts with "ask:" (you can change or turn
  off this prefix). Recued runs your request as a chat, as you, and replies in
  the same thread. It acts only on an email it can show you sent: your sent copy
  is in a mailbox Recued reads, or the email comes from an address you confirmed
  with a code. It reads only what you wrote, not the quoted history, signatures
  or forwarded mail, and the email's attachments come with it. A request that
  arrives too late gets a one-line reply instead of being run. A burst of
  requests pauses email chat until you resume it. A server restored from a
  backup, or a second copy of it, does not answer a request again.
- **Save an attachment to a folder.** Ask chat to put a file in a folder, such
  as "put this in my Receipts folder", by email or in the web app. Recued finds
  the folder by its name and never replaces a file already there. When the name
  fits more than one folder, it asks you which.
- **Reminders that ring.** Ask chat to remind you, and your server rings the
  reminder at its time through your notification channels, holding it during
  quiet hours. Data → Reminders lists your reminders, with Change time and
  Cancel. Reminders you set before this release are moved over when the server
  starts.
- **Customer payments.** A job's Billing shows each invoice's payment history,
  with receipts you can print, download, or email after you review them. Correct
  a recorded payment, or void a duplicate, through a preview you approve. Set a
  payment follow-up for each invoice, and share a payment statement for the
  whole job.
- **Credits and refunds.** Credit an unpaid invoice, credit money already paid,
  record a refund you completed, and fix a credit or a refund. Each change keeps
  the original entries and needs your fresh approval.
- **Customer accounts.** Group a customer's jobs into an account. It has one
  statement, takes one payment split across its invoices, and has its own
  corrections, payment reminders and saved contact details for its emails.
- **Close out a job.** Closeout checks the work, completion, balances, refunds
  and follow-ups before you archive a job, and you can restore it later. Each
  job also has a timeline, and Receivables shows what is owed and for how long.
- **Manage authentication.** For an API connection, mailbox, calendar or file
  source, you can sign in again, switch to another saved app, or move between
  Recued's direct sign-in and a broker, one at a time or in bulk. Recued checks
  that it is the same account and that it can still read before it saves, and
  keeps the name, your choices, stored data and sync. You can also turn sending,
  mail organization or event editing on or off for an existing account.
- **Saved OAuth apps.** Save several Google and Microsoft apps by name and reuse
  them for new connections. Before you replace an app's secret, Recued shows
  everything that uses it and updates the copies you choose together. Note when
  a secret expires, and Recued reminds you.
- **Permissions and cleanup.** Connections → Apps & APIs → Permissions and
  cleanup lists every saved sign-in, what each permission is used for and what
  is no longer needed, and previews a cleanup. A direct Google sign-in can be
  reduced to the permissions it still needs, step by step, and you can pause and
  resume the cleanup.
- **One repair list.** The status bar in Connections gathers failed sign-ins,
  pack permission reminders and app secret expiry dates, with a link to fix
  each. Guided troubleshooting checks a failing sign-in and copies a private
  summary for support. A mailbox or calendar that uses a password takes a new
  one through Update credentials, checked before it is saved.
- **Pack permission review.** Installing or updating a pack shows which
  permissions change and which accounts cover them, with Reconnect now or a list
  to reconnect later.
- **Chat drafts.** Each chat keeps its unsent text, reply choice and files while
  Chat is open.

### Changed

- **Reception → Customer work** replaces Customer jobs, with Jobs, Accounts,
  Receivables, Follow-ups and Sign-offs. A job opens on Overview, Activity,
  Billing, Follow-ups and Closeout.

### Fixed

- **Outlook sending.** Recued now asks Microsoft for Mail.ReadWrite along with
  Mail.Send, which Outlook needs to send. A reply goes as Outlook's own reply to
  the email it answers. Files go in separate requests, so large attachments no
  longer fail as a bad recipient, and a refused send leaves no draft behind.
- **Throttled sends.** A provider's "too many requests" no longer reads as a
  wrong address or a broken sign-in, and no longer switches an automation off.
  Recued tries again later.
- **Calendar sync.** An empty or quiet calendar no longer shows "First sync
  pending" for good, and a calendar's sign-in status now follows its syncs.
- **Mail setup.** A new Google or Microsoft mailbox is confirmed before its
  history finishes importing. Connections shows when the sign-in is saved, when
  the mailbox is syncing, and when the first sync is complete.
- **Chat** stops and says why when a conversation has grown too long to keep an
  answer it needs, instead of fetching that answer again and again.
- **Housekeeping settings** keep keyboard focus and their open sections while
  they save and refresh.

## 26.10.14 — 2026-10-14

A customer can now confirm that your work is done, or ask for fixes, from a
link you share, and Reception shows each job's work, replies and bills in one
place. A saved connection can move its sign-in to Nango without changing its
name, and five Google and Microsoft packs can check that a connection can read
what they need.

⚠ Update Recued before you update the Reception — Approval pack. Its new
completion review needs this release.

### Added

- **Ask a customer to confirm the work.** Once the work is done, Request
  completion describes what you delivered alongside the agreed scope and every
  addition you released. The customer accepts it, or asks for fixes and says
  what to change. Their reply waits in Reception Inbox for you: approving
  closes the task, or reopens it for fixes. It never changes an invoice or
  records a payment.
- **Follow up with a customer.** Set a follow-up date on a request that is
  waiting for its customer. Recued reminds you when it is due and respects
  your quiet hours. For an email follow-up, Recued prepares a draft in the mail
  editor and you send it. Follow-ups stop when the customer replies or the offer
  is cancelled, expires or is replaced, and a retry or restart never sends the
  same reminder twice.
- **Sign-off receipts.** View receipt shows the offer as you saved it, the
  customer's reply and your release. Download it as a file that opens offline,
  or print it. The copy leaves out private quote notes, contact details, reply
  comments and share links.
- **Customer jobs.** Reception → Customer jobs shows each job on one row, with
  its work, replies and bills in separate columns. Search by name, quote or bill
  reference, or show the jobs waiting for a reply, fixes or your review, and
  work with a late bill.
- **Move a connection's sign-in to Nango.** Edit a saved connection and choose
  Switch authentication to move it from your own OAuth app or token to Nango,
  or to another Nango account. Its name stays the same, so packs and workflows
  stay linked to it; the new account may see different data. Recued first reads
  a resource you name through the new account, and keeps the old sign-in if
  that fails. Bulk authentication migration moves up to 20 connections of one
  service with one sign-in, and switches only those whose check passed.
- **See what a change would affect.** Before you sign in or switch, the account
  and impact preview shows the account in use and the one you chose, and the
  packs, workflows, schedules, mail, calendars and files that use the
  connection.
- **Check a pack's access.** On a pack's Access tab, Check access for this pack
  runs a read check for the account you choose. The Gmail, Google Calendar,
  Google Sheets, Outlook and OneDrive packs offer one; update an installed pack
  if Recued asks. A check only reads: it changes nothing and grants nothing.
- **See where a Nango account is used.** Manage OAuth brokers lists the saved
  connections that use each Nango account, with their last use and last check.

### Fixed

- **Approval replies by email** now count only when Recued can tell you sent
  them: the reply's sent copy is in a mailbox Recued reads, or it comes from
  your notification address and your mail provider confirms it with DMARC.
  Before, any email in that mailbox that carried the request's tag and an
  answer counted. A reply that proves neither leaves the request open in the
  web app.
- **AI settings** no longer show an answer meant for settings you have since
  changed, keep what you are typing when they refresh, and ask before you leave
  while a change is still saving. An edit and an on/off switch on the same Free
  pool entry no longer overwrite each other.
- **Keyboard focus** stays visible in the Connections and Automation tabs, the
  Settings menu and the Chat behaviour switches, and the Connections tabs no
  longer scroll up and down.

## 26.10.13 — 2026-10-13

Chat now suggests packs from the marketplace when nothing you have installed can
do what you asked, or when what you asked needs a pack you don't have. It never
installs anything itself. A customer's yes on a Reception link can now continue
a task, a promise or a saved workflow once you approve it. A workflow's mailbox
and calendar settings list yours instead of asking you to type a name.

⚠ Update Recued before you update the Reception — Approval pack. Its new
workflow needs this release.

### Added

- **Chat suggests packs.** When nothing installed can do what you asked, chat
  names up to three packs or workflows from the marketplace under its answer,
  each a link to its page. It does the same when something you asked for needs a
  pack you don't have, such as a PDF before a document reader is installed. It
  suggests only packs whose publisher has the marketplace's Certified badge,
  only in your own chat (never to an outside agent or a customer), and you
  install from the page. Your server searches its own copy of the marketplace
  list, so your words stay on your server. Slack and Telegram answers end with
  the same suggestions. To turn them off, open Settings → AI/Models and find Chat
  behaviour.
- **Continue work after a customer accepts.** An approval link can point at a
  task, a promise you track or a saved workflow. When your customer says yes,
  Reception Inbox shows it for you to approve. Approving completes the task,
  fulfils the promise or starts the workflow, which still asks for its usual
  approvals. If the work or its settings change, the old yes cannot continue.
- **Search customer sign-offs.** Find a request by customer, quote or invoice
  reference, show one status, and page through older requests, 50 at a time.
- **Pick a mailbox or calendar from a list.** A workflow's mailbox and calendar
  settings list yours in the dish form, the run dialog, the automation settings
  and the Run palette; for sending, only mailboxes that can send. A required
  setting with only one choice that fits starts on it and is saved with the
  dish.
- **Review permissions before a Managed OAuth sign-in.** Before you authorize,
  Recued shows whether it will reuse access, reconnect the same account or sign
  in a new one, which permissions are new and which it keeps, and what needs
  each one.

### Changed

- **Managed OAuth broker setup** starts on Nango Cloud, hides the key until you
  show it, and asks before it discards your changes or deletes a profile or an
  account.

### Fixed

- **A self-hosted Nango Connect page** now signs in through your own broker. It
  went to Nango Cloud.
- **The installer's warning about a running server** names only a server running
  this install's program. On macOS it named any Recued program, and on Linux it
  never appeared.

## 26.10.12 — 2026-10-12

A customer can now accept a quote from a Reception link, and once you approve
their answer, the quote is won and its task and invoice are created together. A
connection can come through Nango, a broker you choose, instead of an OAuth app
you register yourself. The shipped workflows no longer name a connection: each
step signs in through its pack's connection, a search reads every connection that
serves it, and a record is acted on in the connection it came from. A schedule,
trigger or timer is no longer switched on for a dish that is missing a setting or
a connection its workflow needs.

⚠ Update Recued before you update your packs. Most shipped workflows changed
shape in this release: a server older than 26.10.11 installs them and then
refuses every run, and the HubSpot and Salesforce packs' maintenance workflows
need this release. Servers older than 26.10.12 are told the update is urgent.
The Invoice Book update needs this release too.

⚠ Update Billable Hours before Invoice Book. Until both are updated, Invoice
Book cannot mark the hours it pulled as billed or delete an hours item, and the
pull run says so.

⚠ A pre-approval of a workflow that works with any CRM or accounting service,
reviewed on an older server, is refused when it runs. Review it again.

### Added

- **Customer sign-offs.** Reception can send a customer a fixed quote and scope
  to accept or decline. Nothing is written until you review the answer, and
  approving it wins the quote and creates one task and one invoice together. A
  changed quote, an expired offer or a repeated answer is refused, and a release
  waiting for you survives a restart. Added work asks the customer and you
  again, adds to the same task and bills the extra amount on its own invoice.
  From the sign-off you can follow the task and the invoice, complete or reopen
  the task, and record payments. These are payments you enter: Recued collects
  nothing.
- **Managed OAuth through Nango.** Settings → Connections offers Managed OAuth
  beside your own OAuth app. Save a Nango profile once (Nango Cloud or your own
  Nango server; its key stays encrypted on your server), then authorize the
  service, test and save. Manage OAuth brokers, under Apps & APIs, creates an
  integration and reuses, reconnects or deletes an account. Mail and Calendar can
  use such a connection. The broker holds the service's credentials and sees the
  requests it passes on; Recued's cloud holds nothing, and your own OAuth app
  still works. So far it has been tried live with Google Sheets and Outlook on
  Nango Cloud.
- **A pack or a workflow can say which Recued it needs**
  (`min_recued_version`). A server older than that refuses it and says which
  version to install. Servers before this release ignore the field.
- **A dish can choose the CRM or accounting connection** of a workflow that works
  with any of them. Left at "Any connection", a search reads every connection
  and each record uses its own.

### Changed

- **The shipped workflows name no connection.** 1,922 workflows dropped their
  connection setting, and each step signs in through its pack's connection.
- **A search that works with any CRM or accounting service reads every
  connection that serves it** when nobody chose one, so a scheduled CRM digest
  runs with two CRMs. If one connection fails, the run fails.
- **Every CRM record names the connection it came from** (`connection_name` and
  `target_id`), and a step acts on a record in that connection when nobody chose
  one.
- **A schedule, a trigger or an auto-run timer is not switched on** for a dish
  that leaves empty a setting its workflow needs, or whose run could not settle
  its connection, and the refusal names what to fill in. A run that starts on its
  own without them is refused before its first step.
- **A checklist says when it cannot judge a row,** instead of showing a green
  row with a blank in it.
- **The Stage Prerequisites Checker** knows HubSpot's stage IDs and shows only
  the current stage's requirements.
- **Eight workflows and three packs no longer ask for `ai_summarize`,** a
  permission that controlled nothing.
- **The workflow validator** warns about a checklist key that does nothing,
  condition text written under `values`, and form answers read through lists and
  loops; three false warnings are gone.

### Fixed

- **Accounting workflows run on QuickBooks and Xero.** They installed and could
  not run.
- **The nine packs of workflows that work with any CRM or accounting service
  install,** and a pack with more than 50 workflows installs from the web app.
- **A record id of the wrong kind is refused.** A contact's id handed to a deal
  step read the deal with the contact's number.
- **Checks written under `values` decide again.** The Title X lead-paint check
  flagged every deal; renewal, meeting-window and AI checks were always on; and
  "Renewal Approaching" never showed.
- **Billing past 200 entries.** Bill Period billed only the first 200 entries of
  a month, and Pull Billable Hours could miss hours past one page, make a second
  item for one hour, or leave a pulled hour billable twice.
- **Eighteen workflows that check their own write** read the result again
  instead of the cached "before".
- **A Reception drop refused at once** no longer leaves an empty file behind
  until the next restart.

### Removed

- **Analyze Deal (Gemini tab).** Use Next Best Actions or Deal 360°, which use
  the server's AI. An installed copy stays.

## 26.10.11 — 2026-10-11

Webhooks work again. From 26.10.6, every webhook delivery to a shipped workflow
was refused at its first step and dropped. A delivery, or a step waiting for
your approval, now also survives a change to its pack's connections. A pack now
holds the connections it signs in with: give it more than one, choose its
default, and let one dish or one run use another. A program a pack runs, such
as a coding agent, is checked against the versions the pack was tested with,
and the pack's page says how to install it. Files in a folder Recued watches
show in search, in the Files tab and in Chat, and Chat can send an email with
files attached.

⚠ The Invoice Book update needs this release. A server on 26.10.9 or older
refuses it, so update the server first.

⚠ A part payment recorded with Invoice Book before this release was saved as a
payment its invoice never counted, and retrying it saved it twice. Updating
does not correct those invoices.

⚠ `--data-path`, `--db-path`, `--host`, `--bind-host` and `--mcp-port` are now
refused. They never did anything: the server ignored them and opened its usual
database. A config file that sets one of the settings removed in this release
still starts, with a warning naming what decides it now.

⚠ An AI key saved with `recued llm set-slot` on a paired server was stored
without the server's own encryption, though inside the encrypted database. It
keeps working; set it again to encrypt it.

### Added

- **A pack holds its connections.** A pack can sign in with more than one
  connection and has a default. On the pack's Access tab you can add one, make
  one the default or remove one, and Remove first says where the pack's runs
  will go. The Connections page shows a grid for each service with two or more
  connections, and a new connection asks which packs may use it. A dish, or a
  single run, can use another connection from the pack's list.
- **Packs of one service share their sign-in.** The Azure DevOps, Deel,
  GoCardless, Stripe and Wise packs sign in through their family's core pack,
  and installing one installs the core pack too. One connection can now serve
  several packs of the same service: the Wise packs installed on a connection
  you had named yourself ran almost nothing.
- **The programs a pack runs.** A pack that runs a command-line program can say
  which versions it was tested with and how to install the program. Recued
  checks the version before each action, and outside the tested range it either
  refuses or runs with a warning, as you choose on the pack's page. The pack
  list shows a program that is missing or untested, and the pack's page shows
  the commands to install it. The Codex, Claude Code, Pi and OpenCode packs
  declare theirs.
- **Files in a watched folder are searchable.** A folder you connect is now
  indexed: its files show in search and in the Files tab, which previews them,
  and Chat can find and read them. You can bring one into Chat as a copy.
- **Chat can send an email with files attached,** once you approve it. With one
  mailbox that can send, Chat uses it without asking.
- **Invoice Book** records how late each invoice was paid, shows what a client
  owes in each currency, and adds "Pays", "Buys" and "Billed" to the contact.
- **Statement Import** keeps each account's balance as the bank last printed it.
  An import that AI runs now asks you twice: for the file, then for the balance.

### Changed

- **The approval card** names the files an action would send, reads a list as
  its values, and gathers the empty fields onto one line.
- **HubSpot.** Checking a Service Key reads which scopes it has, so a pack's
  page names any that are missing and tells you to add them to the key and press
  Probe. The Service Key guide asks for every scope the HubSpot pack uses, and
  the app guide says that a new HubSpot app needs a paid HubSpot plan.
- **S3 buckets** are connected from Data → Files, which searches and previews
  them. Connections → Files offers a local folder.
- **`webhook_port` is now `webhooks_enabled`,** the on/off switch it always
  was. The old name still works.
- **Settings that did nothing are removed:** four startup settings
  (`data_path`, `log_path`, `bind_host`, `mcp_port`) and 23 runtime settings.
- **`recued --help`** lists `serve`, `doctor`, `update`, `archive` and
  `--token`, and names where the database lives by default.

### Fixed

- **Webhook deliveries to shipped workflows run.** Each was refused at its first
  step and dropped, so a Stripe refund never closed its record and a Home
  Assistant camera alert never fired. On its first start this release brings
  out-of-date webhook and public-form permissions up to date; a public form
  that needs more asks you to set it up again. A webhook workflow that changes
  your data, such as revoking access after a refund, asks for your approval.
- **A webhook delivery survives a change to its pack's connections.** Changing
  them replaced the webhook's permission and cancelled a delivery in progress,
  or one waiting for your approval. Both now carry on under the new permission.
  A webhook whose access you revoked, or a step you declined, stays that way.
- **`collection.webhook.public_reachable` turns webhooks on.** The Docker and
  Homebrew instructions named it, and nothing read it.
- **The Exposure page offers Public** once the server has an outside address.
  It refused every Public choice on every server.
- **Steps that call a pack without naming a connection run.** 83 such steps,
  in 35 shipped workflows, were refused; they now use the pack's connection.
- **`recued --mcp` no longer fails to start with "database is locked"** while
  the server is writing.
- **Live updates.** A web app and a server that knew different kinds of live
  event, such as an older server or a web app cached from before an update, got
  no live updates at all. Now only the kind one side does not know is skipped.
- **"Run as" another dish** ran with the main dish's settings. It runs as the
  dish you chose.
- **Invoice Book** dates invoices and payments by your clock, not the server's
  (a VPS runs on UTC), and a part payment works. Each one failed after saving
  the payment.
- **`recued llm`** reads the AI keys of a paired server and encrypts a key you
  set. It could not read them, and stored a new one unencrypted.
- **A refusal is reported as a refusal,** not as a network error, so automation
  stops instead of retrying, and the message says what happened.
- **A command-line action runs the installed program,** never a copy in the
  folder it works in, which an empty or relative PATH entry, or the working
  folder on Windows, let it pick.
- **HubSpot.** The notes, tasks and meetings operations ask for scopes HubSpot
  has. A connection's "Used by packs", the scope pre-fill and pack suggestions
  show again; they had been blank since September.
- **Media uploads with the X pack** work. They failed on every server since late
  July.
- **The Reachability Doctor** checks your handle at its real address, under
  `.recued.net`. It asked about `.recued.cloud`, which the check refuses.
- **A server holding a pre-approval** no longer spends many seconds of CPU at
  every start re-checking it.

### Removed

- **The `/webhook/<name>` address and the Data page's Webhook deliveries tab.**
  Nothing could create such a webhook, so every request answered 404 and the tab
  was always empty. Webhooks are set up under Connections → Webhooks.
- **The service installer,** which nothing could reach. A pack that declares a
  service is refused.
- **DDNS and TLS integrations** that nothing ran.

## 26.10.9 — 2026-10-09

Pi and OpenCode join Codex and Claude Code. Each has a pack, and the Issue
Pipeline can now work your GitHub issues with any of the four. Programs Recued
runs for a pack no longer see your server's secrets, and a new server's first
connections are encrypted from the start. Signing in to a built-in provider
such as HubSpot, Google or Salesforce works from a localhost address. Workflows
that hand a text file to AI, such as receipt capture and transcription, work on
a normal setup.

⚠ A connection saved in a new server's first session, before its first
restart, stopped working after that restart. Updating does not repair it: save
it again.

⚠ Workflows that hand a text file to AI now send that text to the AI you set
up, which can be a free provider. That was always their design; until this
release they failed before sending anything.

⚠ The Pi and OpenCode packs, the Issue Pipeline pack, and the new versions of
Codex Issue Pipeline and Solo Developer Workbench need this release. A server on
26.10.8 or older refuses them before installing anything, so update the server
first.

### Added

- **Pi and OpenCode packs.** Each runs its tool on a local repository: it shows
  the tool's status, runs a task, continues the last or a chosen session, writes
  a commit message and reviews your changes. Neither tool has a sandbox, so
  every run asks you first, and its description says the agent can reach
  whatever your account can. A repository's own settings stay out unless you
  turn on the actions that let them in. Recent OpenCode versions run plugin
  code included in a repository even so, and the pack says so.
- **The Issue Pipeline works your GitHub issues with Codex, Claude Code, Pi or
  OpenCode.** Each keeps its own branch, worktree and sessions, and picks up an
  issue's session where it left off. A Pi or OpenCode session continues only in
  the folder it worked in: if you moved the worktree, the issue says so and
  nothing runs.

### Changed

- **Installing a pack checks every pack it brings before installing any.** If
  one would be refused, the install dialog says why before you press Install,
  and nothing is installed. A pack that needs a newer Recued says so.
- **HubSpot's connection form** asks how you want to connect: a Service Key
  (recommended) or your own HubSpot app (advanced), with a guide for each. A
  pack that needs HubSpot accepts a Service Key connection.
- **Server logs.** The server's own log file is capped at about 10 MB, whether
  it started at login or with `recued start`, each line carries its time, and
  `recued logs -f` follows it on Windows too.
- **The web app.** Chat and Data are easier to move around on a phone,
  contrast and control sizes are fixed, toolbar labels are no longer cut off,
  Saved views show their state while the list is folded, and a Mail
  investigation's context opens as an expandable message.

### Fixed

- **Programs Recued runs for a pack no longer see your server's secrets.**
  Command-line tools, coding agents included, and the services a pack installs
  inherited the server's whole environment: the passphrase that unseals its key
  file, and your AI providers' API keys. They now inherit none of Recued's own
  environment variables.
- **A new server's first connections are encrypted.** A connection saved before
  the server's first restart was stored without its own encryption, though
  inside the encrypted database, and failed after the restart.
- **Signing in to a built-in provider from a localhost address.** HubSpot,
  Salesforce, Pipedrive, QuickBooks, Google, Dropbox, OneDrive, Box and
  SharePoint all ended "Authorization did not finish". A Salesforce sandbox
  sign-in now stays in the sandbox. At 127.0.0.1, the form tells you to connect
  from localhost instead, which providers accept.
- **A mistyped HubSpot Service Key is caught when you save it,** and replacing
  a key with a new one works. Any key passed the old check, and every
  replacement was refused.
- **Opening the HubSpot pack** runs its view with the connection the pack is
  bound to, instead of showing an error.
- **Workflows that hand a text file to AI work.** Receipt capture, invoice
  intake, transcription and meeting workflows sent the text as a document,
  which a normal AI setup refuses, and failed every time.
- **Invoice Book** marks hours as billed when it pulls them into an invoice, so
  they cannot be billed twice, and deletes an invoice item that came from hours.
  Both had been broken since 26.9.25.
- **Client Document Intake** sends a new chase whenever the list of missing
  documents changes. A chase for a different list of the same length was never
  sent.
- **Fundamentals Watch** stores each period's figure. It stored nothing, and
  now keeps a quarter's own figure rather than the year to date; a year-to-date
  figure already stored as a quarter is corrected.
- **The company news brief** shows the stories it finds. It showed none.
- **Google Calendar focus blocks and Reschedule** check that the time is free.
  They looked up free/busy and booked anyway. Now a booked time stops the change
  unless you allow overlaps, and the card names the times that clash.
- **Entrust Identity Verification** describes each kind of report and which
  watchlist category matched, and the watchlist-monitor brief drops a column
  that was always empty.
- **A refusal from a pack's own data** is reported as what it is, not as "check
  your connection", and automation no longer retries it as if the network had
  failed.
- **A Mac server started at login keeps its log.** It kept none, and `recued
  logs` found nothing.
- **A tool that stops making progress is flagged** even while the system trims
  its memory, and one that starts a new process as the last one ends is not
  flagged while it works.
- **A server run from a source checkout** starts under a system-wide Node, and
  two such servers on one Node no longer block each other.

## 26.10.8 — 2026-10-08

Recued now acts on the email it already reads. Bills, parcels, subscriptions,
reservations, orders and calendar invites each start a workflow that keeps
track of what the email means: a bill's due date, a return window, a booking,
an invite on your calendar. None of them uses AI. Calendar times are now right
wherever you are: CalDAV calendars keep each event's time zone, all-day events
stay on their own days, and the calendar workflows read your day on your clock.
A Claude Code pack joins the Codex pack, and `recued unlock` works again.

⚠ The first sync after you update reads every CalDAV event once more. It
corrects events that were stored hours off or under the wrong ID, and starts no
workflow while it does. All-day events stored off their days are corrected too.

⚠ Focus Block Proposer's working hours are now in your time zone. If you had set
them in UTC to match your day, set them back to your own hours.

⚠ `recued lock` and `recued auth-status` are retired. Both had failed since
26.8.1, and they now say what to use instead. `recued unlock` takes only your
24-word recovery key.

⚠ The updated calendar workflows need this release. A server on 26.10.6 or older
refuses them, so update the server before you update the workflows.

### Added

- **Workflows that start on your email.** One pack per kind of email, and none
  of them uses AI:
  - **Bills** turns a bill into a reminder due on its due date. A later email
    that changes the date or the amount updates it, and one that says the bill
    was paid closes it.
  - **Parcels** opens a 30-day return window when a parcel is delivered.
  - **Requests by email** makes a task or a note when you email your own address
    with `+task` or `+note` before the `@`, linked to the thread.
  - **Subscriptions** lists the subscriptions your mail shows, and turns a
    renewal or a trial that is ending into a decision due by its date. A price
    change starts the price-increase check.
  - **Bookings** turns a reservation into a booking with its time, price and
    confirmation code, and moves or cancels it when a later email says so. Two
    emails about one reservation make one booking. Travel-day prep now checks
    the stays and trips in your mail.
  - **Receipts** watches for the refund of a cancelled order, and the monthly
    receipts packet lists the month's orders and bills.
  - **Calendar Invites** turns an appointment invite into a booking, puts an
    invite on the calendar you choose, reminds you to answer, and tells you when
    someone answers an invite you sent or cancels one you received. An update
    moves the event; a cancellation or your decline marks it cancelled. Mail
    keeps the invite from Google, Outlook and other senders, and one invite
    starts one run.
- **A Claude Code pack** runs Claude Code on a local repository, sandboxed like
  Codex. It checks that Claude Code is signed in, runs a task, continues the
  last or a chosen session, writes a commit message and reviews your changes.
- **The Codex pack** returns Codex's own answer, lets one command run for up to
  45 minutes, continues the last or a chosen session, reviews your uncommitted
  changes, and can commit each issue (off unless you turn it on).
- **`recued status` says why the last start failed**, for a server started at
  login or by systemd, where there is no terminal to show the error.
- **For workflow authors:** `date_period`, `date_format` and `date_parse` take
  `time_zone` (pass `{{context.server.time_zone}}`); `date_period` adds
  `tomorrow` and a `date` to measure from; `event_when` says when a calendar
  event happens, all-day or not. A table column can name a field inside each
  row, such as `value.score`.

### Changed

- **Calendar workflows read your day on your clock.** Today, the morning brief,
  the daily note, the end-of-day review, the weekly report, meeting notes, the
  conflict detector, focus blocks, travel-day prep, meeting prep, follow-ups,
  meeting alerts and Reschedule show times in your time zone and an all-day
  event as "All day", on its own day. An all-day event no longer counts as
  hours booked, and an alert before one no longer calls it a meeting.
- **An approval for a change that stays in Recued** (a booking, a commitment,
  an event on Recued's own calendar) says so, and shows its times as dates in
  your time zone instead of numbers.
- **The attention tray says how long each ask has waited.**
- **A trigger says in words what starts it**, filter included ("when a calendar
  invite arrives"). The raw pattern moves to the trigger's details.
- **Installing a pack** lists each workflow only under the access level that
  lets it run.
- **Data → Calendar** marks cancelled and tentative events, offers no Reschedule
  for a cancelled one, and reschedules an all-day event by its days.

### Fixed

- **CalDAV calendars** (Apple, Fastmail, Nextcloud and others) read each time in
  its own time zone. Events from Apple, Outlook-style zones and floating times
  were stored hours off. An event with an alert is no longer filed under the
  alert's ID. An edit changes only what you changed in the server's file, so the
  event keeps its zone, alerts and deleted dates, and moving one occurrence of a
  repeating event moves only that one. Changes and deletions made on the server
  now reach Recued.
- **All-day events stay on their days.** Data → Calendar listed a 24 December
  holiday under 23 December west of UTC, Today dropped an Outlook all-day event
  after midnight UTC, and a reminder "a day before" a holiday fired at 4 pm two
  days before. An all-day event created by a form or by your AI landed on the
  wrong day.
- **Moving an event reaches Google and Outlook.** Reschedule and an invite update
  changed nothing there, and Outlook placed an event in another time zone at the
  wrong hour. An invite's event is now created in your time zone, not UTC, and a
  stay with no time is booked on your day, not the server's.
- **`recued unlock` reaches the server again.** It had failed with "401" since
  26.8.1. It reads the recovery key without showing it, and accepts it from a
  pipe.
- **Windows installer.** Installing the x64 build on an ARM PC no longer fails at
  the last step on a file Windows still holds, and a fresh install that fails
  never leaves files that look finished.
- **Workflows that flag something as upcoming, past or a number of days old**
  work it out again on every run. They had been replayed from a cache for as
  long as the list they read stayed the same.
- **A table on a reception page, or in the server's text output,** shows a
  column that names a field inside each row. It showed "—".

## 26.10.6 — 2026-10-06

A Home Assistant pack lets you check on and control a self-hosted Home Assistant
from chat or a workflow, and its camera check asks your AI about a picture once
Test connection shows a model can see one. Workflows that read your mail and
calendar now read the mailboxes and calendars you have, meeting reminders see
every meeting, and the automatic workflows 26.9.30 stopped get their timers
back. Chat follows a held action through to its answer, an approval says what
it would change, and personal data stays protected in more places. The old mail,
file, calendar, webhook and workflow watchers are retired in favour of triggers.

⚠ If you updated to 26.9.30, an automatic workflow you had paused may start
again: 26.9.30 lost the switches that said which were paused. A one-time notice
lists the workflows that now run, so you can switch any of them off in
Automation.

⚠ A workflow you wrote yourself that uses one of the retired watchers stops at
its trigger. Checking the workflow names what to use instead.

⚠ If apt reports signature errors on a Linux server you installed as root, an
earlier first boot replaced `/dev/null` with a regular file. Reboot, or run as
root: `mknod -m 666 /dev/null.new c 1 3 && mv -f /dev/null.new /dev/null`.

### Added

- **Home Assistant.** A new pack connects to your self-hosted Home Assistant
  with a long-lived access token. It reads states, history, the logbook,
  calendars and camera snapshots; runs everyday controls (lights, switches,
  climate, locks, media, scenes) straight away when you ask in your own chat or
  run them yourself, and asks first when another app, another person or a
  schedule does; and always asks before unlocking a door, disarming an alarm,
  opening a cover such as a garage door, or calling any other service. An
  approval names the device it changes. Its workflows check device health, check
  the house before you leave, report weekly energy use, and control a device by
  its name.
- **A camera check asks your AI about a picture.** It takes a picture from one
  camera and asks a yes-or-no question about it ("is someone at the door?"),
  alerting on yes, or also when it cannot tell. Run it by hand, from chat or on
  a schedule that a motion sensor can gate. The **Home Assistant Camera Alerts**
  pack lets a Home Assistant automation start it through a webhook; what Home
  Assistant sends can only choose a camera and one of the questions you listed,
  never write the words your AI reads. Each snapshot is kept as a file in your
  data.
- **An AI model can be shown pictures once Test connection proves it can.** Test
  connection now also shows the model a small test picture, and a model that
  reads it back is used for steps that send a picture. A pack can keep the files
  it captures, such as camera snapshots, out of the background AI passes.
- **Chat can schedule a workflow**, once or on a repeating schedule, through the
  same checks as the Run dialog; its schedules are listed in Automation. Only you
  can, from your own chat, messenger or local CLI.
- **A trigger can follow a dish's setting**, so a workflow starts only for the
  folder, mailbox or calendar that dish names, and changing the setting re-points
  the trigger. File Toolkit gains **Notify when a file arrives**.

### Changed

- **Follow this work** investigates from the current mail: it rereads the linked
  mail and searches related mail before it answers, quotes the exact passages it
  relies on, and ends with numbered steps that say which need your approval,
  plus open questions. Nothing is created or run until you choose. With **Keep a
  running note** on, chat keeps the mail it read and the last plan, encrypted,
  and refining edits that plan.
- **Retired:** the mail, file, calendar, webhook and workflow watchers, the
  `on_failure` field (it never ran) and the starter templates. No shipped
  workflow used them; triggers on mail, files, calendar changes, a workflow's
  runs and webhooks replace them. The time, time-before-an-event and web-page
  watchers stay.
- **A missing value is never a number in a comparison.** Greater-than and
  less-than comparisons with a missing or blank side are now false, so a missing
  amount no longer passes "less than or equal to 0".
- **A timer says when it really runs**: its time window, or what it waits for,
  in Workflows, Automation and Kitchen. A timer's window now opens in your
  server's time zone, as schedules already did.
- **An approval says what the held action would change**, in the tray and on the
  Approvals page, even when the action lists no reviewable fields; a field named
  like a secret is shown with its value hidden.
- **Chat reaches what its contract grants**, including the actions of installed
  packs, and each call is still checked against its risk and approval. Chat no
  longer offers "Keep as dish".
- **A workflow's webhook follows its main dish**, and saving its settings, or
  making the dish through a schedule, a trigger or switching it on, tells you
  what that did to the webhook.
- **Personal data.** A field tagged `content` hides the contacts your server
  knows and every email address in the text before it reaches an AI, as chat
  does. A step's `pii_fields` also protect values that arrive through a
  reference, and a failed workflow's error message shows the real value instead
  of an alias, including in the audit log.
- **Installing from source** works under npm 12, verifies every package against
  its lockfile hash, and says Node 24 everywhere. `npm run build:binary` on
  macOS leaves a binary that runs, and the install steps say what to type on
  Windows.

### Fixed

- Workflows that read mail or a calendar defaulted to one named `primary`, so
  wherever you have none every run failed. Calendar workflows now read every
  calendar unless you choose one, and mail workflows ask which mailbox to read.
  If yours really is named `primary`, choose it once in the workflow's settings.
  Workflows from Personal Organizer Foundation that you already have, such as
  Today, keep their old copy until you install the pack again from
  Settings → Packs.
- Meeting reminders see every meeting, even with more than 500 ahead, fire for
  none from the past when installed, and read each meeting from the calendar it
  is in. A workflow switched off and on again no longer repeats its last reminder.
- Automatic workflows that 26.9.30 stopped get their timers back, on the dish
  they ran as. Switching one on is refused, with a link to Packs, while its pack
  is not installed.
- Web Watch runs on its own without asking for approval, and installs again.
- An approved or refused held action now reaches the chat: the answer says so
  when it finishes, and the chat stops calling it "awaiting approval". A
  reloaded conversation shows its tool calls instead of raw text.
- The AI extraction step now receives the instructions a workflow gives it. Four
  AI enrichments of your mail (role, company, related threads and topic) run
  once more in the background after the update.
- A label such as `{{item.name}} ({{item.id}})` stays text instead of becoming 0.

## 26.9.30 — 2026-09-30

Switching a workflow on now makes a dish. It asks for the workflow's settings,
and every trigger and schedule of that dish runs with them. A second dish of the
same workflow runs on its own settings, and installing a workflow no longer
starts anything. You can follow the work in a mail conversation and investigate
it in a chat that only reads. A workflow can bring a mail template for you to
keep, swap or copy. And releases and installs are harder to break: a release is
checked where you download it before it is called live, and an interrupted
install recovers to a matching pair.

⚠ An automatic (auto-run) workflow that ran on 26.9.29 stays stopped after this
update until you switch it on. The update takes a copy of your database first,
so rolling back to 26.9.29 restores it, including which workflows you had
switched off.

### Added

- **Dishes: a workflow runs once you switch it on.** Switch on opens the
  workflow's settings; confirming makes a dish and turns on every trigger the
  workflow declares, for that dish. Add another makes a second dish with its own
  settings, triggers, history and failures. Schedules belong to a dish and use
  its settings, and each run records the settings it ran with.
- **Running as**, on a workflow's page, lists its dishes with their state, what
  starts them, and their last and next run. **Automation** is one list by
  workflow and dish, with On, Off, Needs you and Failing filters and a Coming up
  view.
- **Follow this work.** Follow the work in a mail conversation, with AI briefs
  you review and correct, related threads, and an explicit resolution.
  **Investigate in Chat** opens the conversation's chat. The investigation reads
  the exact mail and its documents through the same privacy controls as the
  chat, can only read, and links the exact mail and dates in its answer.
- **Mail templates in workflows.** A workflow's mail template setting can bring a
  starter template: installing creates it with its AI off, an update re-applies
  it, and uninstalling removes it. Settings lists your templates of that kind,
  and Duplicate to edit makes your own copy. The install dialog lists the
  templates a pack brings and says where each workflow's facts come from.

### Changed

- **Installing a workflow starts nothing**, and an automatic workflow runs on
  one timer per dish. `auto_run.default_enabled` is ignored.
- **A release is checked where you download it.** Before a release is called
  live, every download is fetched from releases.recued.com and compared with the
  signed files. Publishing also refuses a release that would move you to an
  older version, or change the files of a version already out.
- **Sign-in comes back to every address that works**: your server's own https
  name, and app.recued.com's page again. Signing in to HubSpot, Salesforce or
  your own OAuth app, and the links in notices, find your server's address
  without `RECUED_PUBLIC_BASE_URL`.

### Fixed

- An install interrupted mid-swap is kept only if it is complete and is the
  release that install was bringing; otherwise the previous one comes back. A
  mixed old and new pair is no longer kept.
- On Windows, a new install is written to disk before the previous one is
  deleted, and a webclient update no longer replaces a good bundle with a
  half-deleted one when a file in it is in use.
- `recued self-test` no longer leaves a probe folder behind.
- Two IMAP accounts no longer share an attachment file.
- An approved document read goes through its reader.
- After an update, Settings → Updates says how it went. The embeddings and
  transcription slots choose a protocol. Messenger delivery keeps keyboard
  focus, and "Saved files" says its name.

## 26.9.29 — 2026-09-29

A large release. Recued can now learn to read a kind of email — a parcel, a
bill, a booking, an order, a lead — and a workflow can wait for what it reads.
Two new packs keep a meeting's loop going from its minutes. Fixes found while
driving the product live cover approvals, mail sends and due dates. And a date on
a task, promise, project or booking is now always stored as a date: dates that
had been stored as text are repaired once, when the server first starts, and a
date can now be removed, on your server and on a partner's. New tables hold the
mail facts; you can go back to 26.9.26, which leaves them unread.

### Added

- **Mail facts: Recued reads your email for facts, and a workflow waits for
  them.** Eleven built-in kinds — a purchase, shipment, return or refund,
  reservation, bill, statement, subscription, payslip or tax form, lead, order
  received, and a request you mail to your own server — plus kinds you make. The
  emails about one parcel, order or booking fold into one thing with a state.
  You teach Recued a sender's emails with a template made from an example email:
  click a value and it becomes a rule. Some emails need no template: schema.org
  markup and carrier tracking numbers are read as they are. An optional AI pass
  fills only the values a template allows, and hides your data from the model
  the way the chat does; Draft with AI proposes a template's rules, which then
  run without a model. A workflow subscribes with
  `{ "on": "mail_fact.<kind>", "fields": [...], "where": {...} }` and runs when a
  thing is created or a value it watches changes. It all lives under Data →
  Received → Mail facts; a template can read past mail; and Automation and
  Kitchen offer "A mail fact" as a trigger. A security notice is skipped before
  any template reads it, and reading a fact needs the same access as reading
  the mail.
- **Meeting Minutes.** Minutes you write become tasks in your federated projects
  and brief the next meeting. No model and no calendar.
- **Meeting Secretary.** One person keeps a meeting's loop from a minutes file:
  tasks proposed by AI, the minutes mailed, the next meeting prepared from the
  last minutes and progress, and the briefing mailed. The mails say when the
  meeting is in your own words and never invent a time. The briefing is written
  the way you ask, in the meeting's language, and keeps to a length you set.
- **A date can be removed.** Emptying a date in the edit dialog now removes it;
  it used to come back after Save. A task's due date is removed with
  `clear_due_at`. On a partner's server, removing a project's target date or a
  task's due date works too.
- **`stop_when`** lets a step end a run as a success when there is nothing more
  to do.
- **`core.storage.shared.patch`** changes named fields of a stored record in one
  step. The follow-up workflows use it, so two of them no longer overwrite each
  other's fields.

### Changed

- **A date is always stored as a date.** A task's, promise's, project's or
  booking's date given as text is converted when it names exactly one moment —
  a day, or a time with its time zone — and refused otherwise. Dates that had
  been stored as text are repaired once, when the server first starts, and you
  are told. A promise dated that way never came due.
- **Date settings.** A date-and-time setting is sent with your browser's time
  zone, and a new date setting asks for a day. Chat and MCP check a workflow's
  date values before it runs.
- **Chat's work tools put each field where its kind keeps it**: a project's
  description and target date, a promise's words and date. Creating a promise
  from chat used to fail every time.
- **A due set as a day is judged by its day**, in your time zone: Today, the
  Tasks filter, reminders and alerts no longer call it overdue the evening
  before.
- **A workflow that writes reads your records fresh**, and "now" is read on
  every run. A cached answer no longer decides a write.
- **Versions:** 75 recipes and 46 packs changed since they were last listed go
  up one, so an update offers the change.

### Fixed

- A partner could never change a date on your projects or tasks. Now they can.
- A federated task moved to a done state is done.
- Data → Files lists the files saved in Recued.
- A held run's result replaces its "held for approval" note once you approve it.
- A mail send that never left can be sent again, and one whose outcome is
  unknown asks you "Did this email go out?".
- An approval that covers a loop lists every call it runs. A held loop item can
  no longer be edited, since one edit reached every remaining item.
- The Cal.com meeting-outcomes packs store the promises a meeting produces;
  every one had been refused.
- A new mailbox's triggers work without a restart, and a restart no longer wakes
  triggers for mail, calendar events and files that did not change.
- Signing in to Gmail, Google Calendar and Outlook works from app.recued.com
  again, and Microsoft sign-in works with your own app.
- A Mac install needs no sudo. The installer is read in full before it runs, and
  the steps it prints work as printed. `recued status` answers correctly past a
  stale pidfile, and `recued version` prints the version.
- Chat shows when a turn is working, and Updates never hangs on a finished
  update.

## 26.9.26 — 2026-09-26

A smaller release. Installing a pack now tells you, before you choose anything,
when it needs another pack that is not installed and does not come with it, and
links to that pack. The enrichment that runs in the background now aliases your
data before it reaches a model, the way the chat does. And five watchers that
read mail and calendar events were reading fields the event never carries, so
they did nothing; they now read the record itself. No schema change: you can go
back to 26.9.25.

### Added

- **The install dialog says what a pack needs first.** When a pack's workflows
  call a pack that is not installed and that it does not bring in, the dialog
  says so before you choose anything ("This Pack needs Federated Projects. It is
  not installed, and this Pack does not bring it in."), with a "Get Federated
  Projects" link to that pack's own page, and holds Install. That pack's own
  dialog then asks what it may do. Such an install used to be refused only after
  you had made every choice, and it left the packs it brought in installed. The
  server now refuses it before anything is installed, whoever asks, and names
  every missing pack.

### Changed

- **OCRmyPDF brings PDFToText in with it.** Its notes workflow uses it, and the
  install was refused on any server that did not already have it. A server that
  has PDFToText keeps it as it is.
- **The install dialog no longer tells you to choose "Read + write" for a local
  tool another pack brings in.** Its commands are allowed in the tools dialog,
  whatever its Access, so the note was wrong either way.
- **A list you type with spaces reads as the list it spells, where the list can
  tell.** For a list of numbers or of choices, such as notification channels and
  weekdays, `slack email` is Slack and email, and `1 3` is Monday and Wednesday.
  A name that is not one is still refused by name, and an open list, such as
  tags, still needs commas.
- **An existing customer is someone with an open or won deal**, for the "new
  inquiry from an existing customer" notifications. A lost deal alone no longer
  counts, and a sender is also matched against the contacts mirrored from your
  CRM. The cross-vendor version no longer asks for HubSpot and Salesforce
  permissions it never used, so its update asks for nothing new.

### Fixed

- **Five watchers did nothing.** The contact timeline rollup, the three "new
  inquiry from an existing customer" notifications and the meeting reschedule
  tracker read the sender, or the meeting's start time and attendees, from the
  event, which carries only a pointer to the record. Each reported success and
  did nothing. They now read the record.
- **New mail was rarely enriched once a pass had finished.** A finished pass
  remembered the last message it walked, and new mail usually sorts before it.
  Each pass now starts over; it re-reads what it already did but spends nothing
  doing it again.
- **Daily Ops took a sender whose address merely contained yours for you**, so
  the unanswered-inbound radar dropped that thread from "waiting on you". It now
  matches your address exactly.
- **A pack you had not installed showed a Use tab** on a server running from a
  source checkout, and its view ran only to be refused because the pack was not
  installed. Such a pack now opens on its details and runs nothing, and a link
  to its Use tab lands there too.

### Security

- **Background enrichment now aliases your data the way the chat does.** It
  sent structured record content to the model as it was, and fell back to the
  raw input whenever aliasing failed. The whole content of each call is now
  aliased, keys included, and an aliasing error means no call is made: the
  record is retried and marked failed at the fifth attempt, and a task that
  works across many records pauses after three failed cycles in a row. This
  change does not cover AI steps in recipes, or documents.

### A note on upgrading

- There is no schema change, so going back to 26.9.25 is clean.
- Updating OCRmyPDF installs PDFToText if you do not have it.

## 26.9.25 — 2026-09-25

Three kinds of work dominate this release. An update now keeps what you chose —
who a pack is shared with, what it may write, which automations are on, which
public forms take submissions — instead of coming back with a fresh install's
answers, and it shows you what it will change before you press Update. A new
month-end closer books an imported bank statement into Ledger book and closes
the month against it, fed by a spreadsheet import you set up by pointing at your
file's own columns. And a pack view that would write, spend or send no longer
runs by itself when its tab opens; it waits for you to press it. One repair also
changes customers' access, once, on the first start: if you sell passes or enrol
students through DeepTutor, read the note on upgrading before you apply this
release.

### Added

- **A month-end closer books your bank statement into Ledger book.** The new
  pack installs Ledger book and Bank statement import with it; give both
  "Read + write". Link your bank account once, and "Month to close" shows the
  month side by side: booked, not booked, and the statement against the books.
  Up to 30 ticked lines book together or not at all, each entry named after its
  statement line so a line cannot be booked twice, with the amount read again
  from the imported statement rather than taken from the page. "Match lines
  typed by hand" pairs a line with an entry you already have when the amounts
  agree to the penny and the dates are at most seven days apart.
- **The closer suggests accounts from your own history first.** "Book as
  suggested" uses the account your earlier booking of the same description used,
  however old. "Suggest accounts with AI" asks your model only when you press
  it, only for lines your history cannot explain, and only among your open
  accounts in the bank's currency; any other answer is thrown away, and if your
  books cannot be read, nothing is sent.
- **Close the month against the statement.** Type the closing balance printed on
  the statement; the difference must be zero or come with a reason, and checking
  writes nothing and lists what stops the close. A sealed month refuses booking
  and matching, and unsealing or sealing again is one click. Ledger book itself
  is not locked, so the close screen tells you when something was posted after
  the seal. A month with more than 1,000 rows in any search the closer needs
  stops before anything is written.
- **Explain the month, and hand your accountant a package.** "Explain the month"
  lists the income and expense accounts that moved against last month by at
  least 50 and 5% (both are settings), and "Ask AI to explain" sends only lines
  with no explanation, or with an AI one written for other figures, so yours are
  never replaced. The package is a summary and every line of the month as CSV,
  money in and money out as separate positive columns, with your explanations,
  ready to copy. A month-end reminder, on a schedule you add, tells you when
  last month is not sealed or a sealed month has changed since, and is otherwise
  silent, including about a month you unsealed on purpose.
- **A guided spreadsheet import.** Bank statement import, Expense Ledger and
  Photo Attribution's roster now open a form, from a pack's Use tab or Run in
  Recipes, where you upload the file, match each field to one of its own header
  cells, and press Check, which runs the import on your server without recording
  anything and shows the first 10 lines as they would be stored. Before, the
  bank importer wanted six header names typed by hand, and a misspelt one
  imported every row with that field empty while reporting no failures.
  "Remember these columns" keeps the mapping.
- **Keep your version of a line, or take the file's.** "Keep what I already
  have", beside Import, is ticked by default. Unticked, the file updates only
  the columns it carries, such as a bank line's running balance or an expense's
  tax, category and note, and never your period, currency, account or card; an
  import nobody sees the box for, from chat or a schedule, keeps yours. Before,
  both importers refused every line you already had with different details, and
  uploading a statement again refused the lines it shared with an earlier
  upload.
- **Imports read a decimal comma, and the date format you name.** Under More
  options, the bank and expense importers ask for the decimal mark and a date
  format such as dd/mm/yyyy; before, `1.200,00` became 1.2 on every line of a
  European export, and dates were kept as written, which do not sort. A wrong
  decimal mark now leaves an amount unreadable rather than 100 times off, every
  amount that read correctly before reads the same, and a thousands mark you had
  saved as "." carries over as a decimal comma. Dates are stored as YYYY-MM-DD,
  a two-digit year must come last in the format, and a date that reads only in
  another order stops the import before anything is written. Setting a date
  format for a file you imported before brings its lines in again as new, which
  the setting warns you about.
- **Re-apply a package to its customers, choosing what and who.** Re-apply its
  permissions, its length, or both, to everyone still active, everyone nobody
  changed by hand, or the customers you tick; closed customers are always left
  alone, and nothing is written until you press Re-apply after a preview. End
  dates are set exactly, the customer's start plus the package's length, so they
  can shorten: a running pass whose length has run out ends now, then gets your
  grace period, and one whose access has already ended is left alone unless you
  pick it. Whether a date or an agreement was changed by hand is recorded from
  now on (customers from before then are compared with the package). It is on
  the package's new Re-apply tab, which replaces "Give everyone the new
  package", and as "Re-apply their package" on a customer's page.
- **Open a quote request by hand.** Most quote requests arrive by phone or in
  person, so "Open a quote request by hand" takes the customer's email, what
  they asked for and a reference, and sends nothing; "Price and send a quote"
  prices either kind. It comes with Seller Quote Request 4.
- **A pack can bring saved views of its own.** An installed pack may add up to
  20 Data views on an allowance of their own, so your 100 are untouched, listed
  in Saved views in a group named after the pack. The pack keeps each view's
  name and settings, so you cannot rename or delete one, but you can hide it,
  and the alert and review mark on it are yours.
- **When an update replaces a saved view you had set up, it asks first.** A pack
  view is known by its name, so a renamed view arrives as a new one. The old
  one, if you had set it up, is retired rather than deleted, its alert stopped
  and its settings kept, and Saved views asks whether to set up the new view the
  same way, keep the old one as your own, or dismiss.
- **More pack lists open the row they show**, among them Client Document
  Intake's "Accept documents in bulk", Shortcut (with a new story detail page),
  PandaDoc and Wise. Honeycomb's Open control, added earlier, is now offered to
  packs already installed.
- **For recipe authors: a Records search can read every page, and the annotation
  and link steps work.** A search step that sets `pages: "all"` reads up to
  1,000 rows instead of one page of at most 200. Listing, searching and deleting
  annotations and links existed only in testing and failed on every real run;
  they work now, and a delete refuses a filter key it does not know, or a field
  that resolved to nothing, rather than deleting more than was named. The old
  annotate and link steps are retired in favour of the create steps, and a
  recipe can now retire one of its own settings by name and say what its saved
  value still means.
- **Packs for 49 vendors follow what those vendors publish today, and several
  gain operations.** New: a Continuous Integration - Vercel pack that reads CI
  runs, jobs and their logs and can retry a run; OneSignal's Journey Builder;
  ten Make operations, among them connection and key locking, adopted after
  seven weeks on hold; 36 operations across Deel's ten packs; and Personio's
  recruiting operations, now out of beta. Further additions reach Confluent,
  Aiven, Render (holding out the eight new operations that return environment
  variables or secret files), Pulumi Cloud, Ashby, GitBook, PlanetScale,
  Zendesk, Fivetran, Statsig, Hightouch, Close, Outreach, ClickHouse Cloud,
  Apollo, Hetzner Cloud, Honeycomb, LaunchDarkly, PandaDoc, Temporal Cloud and
  Vercel. Attio's 20 new routes are held for review.

### Changed

- **A pack view that would write, spend or send now waits for you to press it.**
  A view runs by itself when its tab opens and whenever its pack's data changes,
  and the check that allowed this never looked at built-in steps: 49 shipped
  views held a write, such as a mail send or a shared-record delete, and 114
  called the built-in AI. Each view is now asked whether it changes anything and
  whether it costs anything to run again, a notification counting as a change,
  and 173 views and one lookup became buttons. A webclient that cannot get that
  answer from the server treats the recipe as spending, so an older server
  cannot turn a view back on.
- **Operations a vendor bills per call are marked, and a view that calls one
  waits for you too.** Eighty-two operations now carry the mark: AI generation
  and embeddings, reranking, transcription and speech, paid search, scraping,
  crawling and computation, and data-enrichment credits. Seven shipped views
  called one, among them four Tavily views, Exa search and Wolfram Alpha, and
  they are buttons now, as a view calling the built-in AI already was. The mark
  decides only when a view runs; no cost is counted anywhere.
- **The update dialog shows what it will change.** It used to show only the
  operations you had set rules for; it now lists those first, then everything
  Added, Changed and Removed, and names each public form or link that would
  stop, each automation it would switch off, and each saved setting the new
  version no longer uses. There is no rename: a removed operation keeps your
  rule for it, doing nothing in case it comes back, and its replacement arrives
  at the pack's defaults.
- **Uninstalling a pack removes what its recipes leave behind.** It used to
  delete the recipes but keep their install settings, named setups, schedules,
  your triggers and auto-run, so schedules failed "recipe not found" every time
  they fired and a reinstalled recipe came back tripped. They now go with the
  recipe, on uninstall, on an update that drops it and on a delete, and the
  Delete confirmation lists them; connections and shared settings groups stay. A
  recipe the server still bundles is left installed, with its settings,
  schedules and triggers.
- **A notification goes to every channel you have set up, and in-app is built
  in.** A reminder that named no channel went to a fixed list, so every channel
  you had not set up reported a failure, and in-app needed a connection nobody
  could add. A channel setting left empty now means every channel you have set
  up, rather than in-app alone, and four recipes and eleven packs that notified
  without saying so now say so when you install or update them.
- **Weekdays and notification channels are checkboxes.** Weekday settings wanted
  "1, 2, 3, 4, 5" typed, with nothing saying 1 is Monday, and channel settings
  wanted channel names; they are now boxes, Mon to Sun and Slack to In-app. No
  channel ticked means every channel you have set up, while a weekday list with
  none ticked is refused before it is saved, since the recipe would never run. A
  server still on 26.9.21 installs these recipes too, and keeps the text box.
- **Today and Saved views have pages of their own.** Today, which gathers tasks,
  commitments and calendar across sources, moves to `#today` with its own place
  in the drawer and can no longer be saved as a view, and Data now opens on
  Contacts; a saved view that opened Today ("My day") opens `#today` instead.
  Saved views moves to `#views`, between Contacts and Data in the drawer. Old
  addresses, including links in notifications already delivered, still open.
- **In Seller, a row's preview shows the item itself.** It used to describe the
  list: its name, the record's id and the page number. It now shows the item's
  own details (for a package, who is on it, its pass, its limits and its source)
  and one button that opens it. On a package, the "Customers" tab is now
  "Re-apply", and on a phone the re-apply preview no longer runs off the screen.
- **The tool list and the recipe list arrive in pages.** Each was one message
  with a row per installed tool or recipe, and on a server with 1,051 packs the
  two together came within 256 KB of the 16 MiB at which the connection gives
  up. Both now come in pages of at most 1 MiB, and the tool list no longer
  carries each tool's full argument schema, which the screen reading it never
  used and which was more than half its size; the model that calls a tool still
  gets it. An older webclient, which does not ask for pages, still gets whole
  lists.
- **What a vendor withdrew or renamed leaves its pack.** Daytona withdrew
  account unlinking and SMS two-factor enrolment, renamed its account-providers
  read, and now takes 15 paging parameters as text ("100"); Make withdrew its
  LLM configuration and cashier products and moved two sets of routes, which
  renames their operations; Zendesk, PlanetScale, Outreach and Wise each
  withdrew writes, and Wise's v2 business-profile pair ships again; Deel renamed
  its IT asset and order reads; and LaunchDarkly folded AI Configs into
  AgentControl without changing their permission levels. A renamed operation
  appears in the update dialog as Removed plus Added, and a rule you set on the
  old name is kept but does nothing.
- **Northflank's operations ask for a team, and Samsara's attribute update is
  admin.** Northflank shipped each operation twice, for the key's default team
  and for a named team; only the named-team form ships now, so each of its
  eleven workflows asks for the team at install. Samsara's attribute update is
  admin rather than write, as its pack intended, so a delegation rule for writes
  no longer covers it. Three Samsara hub-location operations carry the vendor's
  notice to use places instead: closed to new customers on November 1, 2026,
  removed on November 1, 2027.

### Fixed

- **An input a recipe left out reached built-in steps as an empty value, and
  shipped recipes broke on it.** The paid-pass recipes and the free DeepTutor
  enrolment gave access with no end (see the note on upgrading); four
  plan-change recipes were refused on every Stripe, Paddle and Lemon Squeezy
  change; eleven recipes read an empty calendar while reporting it fresh;
  creating or updating a project, and all 16 work-item lists, failed; and link
  and annotation deletes reported success having deleted nothing. A left-out
  input is now dropped before the step sees it, and the refused plan changes
  repair themselves wherever the provider's reconciler runs. Updating a booking
  without naming its slot wiped the slot, and that cannot be repaired or even
  detected: a slot may be empty by design, and no copy of the old one was kept.
- **Twenty-six shipped recipes had a step that could never succeed**: summaries
  passing the wrong input names, digests passing a body where the notification
  step needs text, and enrichment lists with no topic. All are repaired and
  republished. The recipe checker now looks at every step and warns, rather than
  refusing, when a step lacks an input its type requires, because a server
  refuses a whole recipe over one error and that would stop recipes that run
  today.
- **A pack update keeps every choice you made.** An update re-ran the install,
  and whatever it did not carry came back as a fresh install's answer: it
  withdrew the pack from every customer and agreement, turned a revoke for one
  agreement into a grant, moved an owner with two accounts to the first one
  matching by name, and took a "Read + write" pack's writes away unless you
  re-picked, which broke Bank statement import's importer. The dialog now starts
  at the pack's current audience, account and Access, never higher, and door
  scopes, command-line allow-lists, AI-token operation lists, customer templates
  and grants set by hand stay as set. Operations an update adds reach only the
  pack's existing share, and re-reviewing a generated MCP pack no longer narrows
  it back to Read, only you.
- **An update no longer stops what was already working.** A saved setting that
  an update dropped made every run refuse; it is now set aside, and kept in case
  a later version wants it back. A public form or booking link refused every
  visitor after any update, even a one-step fix, until you bound it again in
  Reception; it now keeps working, Records pack updates included, unless its
  form fields or the offer it sells changed; a door that needs fewer permissions
  is re-made without asking, and one that needs more waits for you. An update
  that changed a trigger created its replacement switched off; when one trigger
  becomes one other, the replacement now keeps your on/off state, settings,
  continuity and poll interval, and never switches on what you had off.
- **Installing a pack no longer updates a Records pack you already have behind
  your back.** A pack that needed a newer Records pack updated it as part of its
  own install, skipping that pack's update review and resetting it to its
  defaults: installing Seller Quote Payment Events would have dropped your quote
  requests from "Read + write" to "Read only" and ended their share with your
  agreements. The install now stops before writing anything and tells you to
  update that pack first from Packs, and the install dialog warns you before you
  press Install; a pack that holds no records is still updated along the way,
  with your choices kept.
- **An install asks about every pack it brings in.** The packs an install
  brought with it were installed at Read only whatever you chose, so a workflow
  writing into one, such as Invoice Book updating Billable Hours, was refused on
  its first run. The dialog now gives each its own Access choice, lists the
  permissions they need (without which Personal CRM could not be installed from
  it at all), and sends the Access level it shows, where "Full access" could be
  silently refused. A marketplace pack now brings in the packs it needs from the
  marketplace, and a refused install names the pack you need to install first.
- **A Records pack whose recipes changed is offered as an update.** It counted
  as up to date on its pack version alone, so an owner who installed Bank
  statement import on 26.9.21 was offered nothing and kept the old import form.
  The Packs page now offers "↑ Update recipes", which goes through the usual
  review.
- **A new link for a customer keeps their agreement.** "Reissue token" and
  "Message customer" issued a new contract stamped from the package template,
  resetting what you had set for that customer: grants and revokes, shared
  packs, command-line tools, their usage cap and their usage so far. The new
  contract now carries the old agreement whole, and a retired template no longer
  blocks a reissue. Moving a customer to another package still resets them to
  it, and says so.
- **Webhook packs install and update from Settings → Packs.** None of the 14
  bundled webhook packs could, because the dialog never asked which webhook each
  binding should use. It now offers the ones that fit, starts at the one in use,
  and links to Connections → Webhooks when none does; an update keeps each
  binding's webhook, and a webhook door you revoked stays revoked through a
  reinstall.
- **A paid quote now reaches paid.** The payment observer listened for a webhook
  no pack declared, so on a real install a paid quote never got there. A new
  pack, Seller Quote Payment Events, declares the Stripe checkout webhook and
  takes over watching for payment; it needs Seller Quote Request 4, and its
  install stops and says so until you have updated that pack from Packs.
- **Every seller order read is fresh.** Seller order reads could be served from
  a cache up to a minute old, so a payment could hit a conflict at its confirm
  step, a fulfilment, renewal, pause, cancellation or tier change could act on a
  stage the order had already left, and the quote board showed a priced order as
  unpriced for a minute. All 43 in the shipped recipes now read fresh.
- **An installed pack's Use tab shows its views and lookups.** Every read on an
  installed pack appeared as an operation button, because the read-only check
  could not read the steps install had rewritten: Rental Book showed eighteen
  buttons, its lists and detail pages among them. It now shows 4 views, 3
  lookups and 11 operations, and over a thousand read-only pack recipes became
  views and lookups. A bookmarked or reloaded detail address now opens its
  record instead of the pack's first view, after a wait that took 5 to 15
  seconds in testing.
- **A time gate reads 7 as Sunday, and three watchers stop failing every tick.**
  Ten recipes' weekday settings say "1=Mon..7=Sun" while the time gate took 0 to
  6, so Personal circle health brief and Unified Work Queue were refused on
  their own defaults and had auto-run switched off; 0 and 7 now both mean
  Sunday. A watcher got an empty value for an input it was not sent, so "Meeting
  alerts before each event" failed every minute and Web Watch & Research's two
  page watchers were refused on every tick. A recipe these switched off stays
  off until you turn it on again.
- **A list setting is saved as a list, and a refusal says what it is.** The
  settings form saved a list as the text typed into it ("slack, email"), which,
  among other things, made the time watcher refuse every window. A refused input
  was reported as a network error, which an automation retried and an AI caller
  read as "come back later"; each kind of refusal, such as a missing record, a
  locked server or a mistyped schedule, now has its own name, and the run dialog
  shows the first error and its step under "Run returned errors". A recipe step
  that schedules a recipe now checks its packs first, so it can no longer arm a
  schedule that fails every time.
- **A run from the webclient is waited for as a run.** It gave up after 30
  seconds, while one AI step alone can take 20 to 40, so runs that finished were
  reported as timed out. The wait is now 5 minutes, and a longer run says it is
  still going on the server, with its result in Logs.
- **A date lands on the day it names.** West of UTC, a date with no time showed
  a day early (Jul 31 for 2026-08-01), and 19 recipes took "today" from the UTC
  clock, so from the evening on it was already tomorrow: bookings were dated a
  day late, and on a month's last evening "last month" meant this month. "Today"
  is now the server's calendar day.
- **A spreadsheet search no longer saves a file every time it runs.** The CSV
  filter step stored its matches as a new file on each run while rated a read;
  it is now rated a write, and a new CSV rows step returns matches without
  saving anything. "Search a spreadsheet like a database" in Excel Workbook Desk
  uses it, and reads a named CSV file under your Files permission, which no CSV
  step could do on a real server.
- **A batch AI step works on OpenAI-compatible models.** A batch returns a JSON
  array, one entry per record, but every structured call asked for JSON mode,
  which on those models returns a single object, so a batch came back with one
  record's answer and failed. Batch calls no longer ask for it; Gemini keeps its
  JSON mode, which accepts arrays.
- **A run that failed after some of its writes landed is asked about, even if
  the first attempt was missed.** The server asks you about those writes, but
  the question was raised on a best-effort basis, so a missed one left the run
  silent. Each start now checks the 200 newest failed runs and asks about any
  that were missed; a run the server crashed in the middle of is still not
  covered.
- **A recipe's Definition shows its steps again, and its card's "→ slack" and
  "reads …" labels are back.** Both broke in 26.9.21, when the recipe list
  stopped carrying step bodies: the Definition showed a recipe with no steps,
  and the labels went missing or undercounted. The detail view now reads the
  whole recipe, and the server sends the labels.
- **The drift and promotion banners come back when they should, and stay
  dismissed when you dismiss them.** Dismissing the drift banner lasted only
  until the next reload; it is now saved on the server and holds until the
  verdict changes. The banner suggesting that a topic run automatically showed
  once, to whoever was looking at that moment; it is now drawn from the stored
  suggestion, and hidden once dismissed or once the topic runs automatically.
- **A pack is no longer refused at install because the machine was busy.** The
  check that refuses request patterns slow enough to hang the process allowed
  each measurement 50 ms, and the slowest shipped pattern took 63 ms under load,
  so a busy machine refused the MongoDB Atlas networking pack outright. The
  limit is now 250 ms, every known catastrophic pattern is still refused, and a
  pattern is now also measured at its field's own maximum length.
- **Descriptions say what an operation does and count what a pack holds.** Forty
  operation descriptions contradicted their own operation (36 Airbyte reads said
  approval was required every run, and never asked), and pack descriptions gave
  the wrong number of built-in actions in 63 packs and of workflows in 36. Every
  count now matches; HubSpot and Salesforce, for instance, now say 7 workflows,
  which is what installing them gives.
- **Approval buttons leave room for the question**, which three buttons used to
  squeeze into a column of single words; the run palette's recipe list shows
  more than one option at a time; Download works on a file that cannot be
  previewed; Kitchen offers its form-response templates again; Retry in
  Settings → Notifications puts focus back on the first switch; a chat message
  the server refuses shows its error beside your draft; a Data → Files search
  typed while a cloud source is loading is no longer dropped; and the Vercel
  sandboxes list reads past its first page.

### Security

- **A new contract keeps exactly what its creator granted.** At each start the
  server gives 17 basic tools, such as mail search, memory write and recipe run,
  to contracts older than the tool gate, and nothing marked a newer contract as
  already handled, so every contract made since the last restart got all 17 at
  the next one: a door made with a short tool list, and a customer package
  template made with none, which every customer issued from it then copied. On
  most doors the token's own tool checklist still applied, so this removed one
  of two guards. It now runs once per server; nothing already granted is taken
  away.
- **A webclient paired to an older server no longer treats every recipe as
  read-only.** Such a server does not say whether a recipe is read-only, so the
  webclient judged from the list row, and since 26.9.21 a row carries no steps,
  so any recipe, a delete or a mail send included, looked read-only and could
  run as a view. A recipe it cannot judge is now a button.
- **An S3 file step can no longer reach the bucket itself.** A path that was
  left out, resolved to nothing, or collapsed to nothing (".", "..", "a/..")
  addressed the bucket instead of a file, so a delete could delete an empty
  bucket and a read returned the bucket's listing as the file; on a path-style
  endpoint such as MinIO, ".." reached the service root. A chat or MCP call that
  left out the path could do this. Reads, writes, deletes and stats now refuse
  such a path before any request goes out; listing, and names with dots inside
  them, are unaffected.
- **Two Ledger book operations that rewrite tags in bulk now ask every run.**
  They were marked destructive but set never to ask, so once the pack was
  granted they ran without a prompt, unlike its eight other destructive
  operations. A check over every shipped operation now catches a destructive one
  that never asks.
- **The `webhook-inventory-planetscale` recipe is withdrawn.** Its whole output
  was PlanetScale webhook signing secrets. Its pack no longer includes it, and
  the marketplace no longer lists it on its own.
- **A sensitive read is an ordinary read: your grant is the permission.** Reads
  tagged sensitive were set to ask for approval, but under every default trust
  ceiling nobody was ever asked, while their descriptions promised otherwise.
  They now run unasked, as they already did, and no description says otherwise;
  the tag stays as a record of what a read returns, and reads that return a
  credential say so. The one change in behaviour: if you set a door's trust
  ceiling to none, you were asked for these reads, and are not any more.

### A note on upgrading

On its first start, this release changes some customers' access, once. The
defect described first under Fixed left every pass sold through the paid-pass
recipes, and every free DeepTutor enrolment, without an end. The first start
gives those passes the end they should have had, on evidence only: a paid order
for that package linked to the customer, or a DeepTutor student record for its
class, and the package unchanged since. A pass whose end has already gone by
ends at that start, never in the past, and your usual grace period (72 hours
unless you have changed it) applies before access stops; a customer who had
access before their pass gets the pass's end, the least they are owed, and is
flagged for you to check.

A missing end date is not proof of the defect — lifetime access can be
deliberate — so a customer with no such trace, or on a package edited since, is
listed and left as they are. You get a notice naming every customer changed and
when their access now stops, and every customer left alone and why, with how to
decide; it links to the package's Re-apply tab, or to the packages list when
they are on several. The repair is recorded together with its changes, so it
runs once, and a failure part-way changes nothing and it tries again at the next
start. The server log says how many passes were given an end and how many were
left for you.

Some approvals you gave on 26.9.21 will be asked for once more: an approval
covers exactly what a step runs, and a built-in step that leaves out an input
now runs something different.

The notice's link needs a webclient from this release, since older webclients
have no Re-apply tab; an older webclient keeps "Give everyone the new package",
which this server still accepts. Paired to an older server, this release's
webclient says to update the server, and treats a recipe as spending whenever
the server cannot say whether it spends.

Every recipe and pack changed since the last marketplace publish carries a new
version — 360 recipes and 747 packs — so the copies you have installed are
offered the change. The 22 bundled packs whose operations are now marked as
billed per call reach a server only through this upgrade: 26.9.21 refuses that
mark, and never reads the published copy of a pack it bundles.

This release adds two database tables and two columns, and rebuilds nothing.
Going back to 26.9.21 afterwards boots and reads your data, with four caveats.
The end dates the repair set stay. A pass sold while reverted comes out without
an end again, because 26.9.21 still has the defect, and the repair does not run
a second time when you upgrade back. An end date set by hand while reverted is
not recorded as set by hand, and that record is what Re-apply reads to tell your
changes from the package's. And a recipe whose update set aside a setting you
had saved refuses every run on 26.9.21 until you clear that setting.

## 26.9.21 — 2026-09-21

Two kinds of work dominate this release. An installed pack stopped being a card
you press and became something you navigate: a row opens where it sits, at an
address you can bookmark and send to someone else, and the apps you actually use
can be pinned where you can reach them. And a measurement pass on what crosses
the connection between your server and your browser found three responses
carrying data nothing on the other end wanted — one of them large enough that
your browser received none of it while the server recorded a success.

### Added

- **A row in a pack's list opens where it is, at its own address.** Pressing a
  row action used to open a form over the list. It now runs in place and gives
  the result a real address, so you can bookmark it, send it to someone, and use
  Back to return to the list you came from. A link is honoured only if the pack
  still offers that view as a read — so a pack update that turns a view into an
  action quietly disarms every link pointing at it, rather than replaying an
  action you did not mean to run.
- **Pick rows, then act on the set.** A list can select several rows and run one
  thing over all of them.
- **Pin the apps you use to the navigation drawer.** A pack's Use tab has a Pin
  control, and pinned apps sit directly under Chats on that device. Unpin
  everything and the drawer is exactly the list it was before — the section
  disappears rather than sitting there empty.
- **A pack's view refreshes when its own data moves**, instead of showing you
  what was true when you opened it.
- **See what changed since you last reviewed.** A saved Records view can show
  the rows that changed since you last said you had looked, and you decide when
  "last looked" is. Nothing new is recorded to make this work; the change log
  was already being kept and simply had no reader.
- **A drift notice is still there when you come back.** A verdict about an
  assistant's confidence drifting used to be shown once, to whoever happened to
  be looking at that moment — a check that ran at 3am was seen by nobody. The
  verdict is stored and the notice is drawn from it, so a reload or a fresh tab
  shows it.
- **A recipe can be fetched by name.** Opening one in the editor used to mean
  downloading every recipe on the server to use one of them.

### Changed

- **Your browser stops downloading things it never reads.** The recipe list no
  longer carries the body of every recipe (10.3 MB to 3.8 MB on a large server,
  and the browser asks for that list many times in a session), the pack list no
  longer carries each pack's full manifest, and opening one recipe in the editor
  now costs about two kilobytes instead of ten megabytes. The two answers that
  genuinely needed a recipe's body are computed on the server and sent along.
- **Confidence drift is decided on how often the assistant declines to answer**,
  which can be stated in a sentence, rather than on the distance between two
  histograms, which cannot. Where that rate is unavailable the older measure is
  still used, but only where it can see.
- **A drift warning now needs enough evidence to mean something.** The sample
  floors were raised after measuring how often the old ones fired on two
  samples drawn from the same distribution — where every warning is false by
  construction. Roughly one in seven was.
- **A stored assistant result is final until the question changes or you say
  otherwise.** It is invalidated by a change to what was asked — the content, or
  the prompt asking about it — or by you. Never by a change in which model
  answered, or in how it has been answering lately.

### Fixed

- **Two storage areas were blocked from writing on every server, from first
  boot.** Creating a schedule could not succeed anywhere — not under load, not on
  a full disk, but on an empty install, always. Each area keeps a reserve, and
  the reserve has a floor; where the floor was larger than the whole allowance,
  the "full" threshold computed to zero bytes and an empty area was already over
  it. The reserve can no longer take more than half of an allowance, so this
  cannot happen to a new area either.
- **The Packs panel could wait forever.** The response was built correctly and
  was too large to send, so the connection was closed and the browser received
  nothing, while the server's own record said the call had succeeded. Attaching
  every pack's manifest to a list was the cost, and it grew with the number of
  packs installed.
- **A reply that cannot be delivered now says so** instead of leaving whoever
  asked waiting for an answer that was already dropped.
- **A list placeholder appeared as literal text in seven recipes.** A reference
  to the current item resolved in one kind of loop and not in another, so the
  characters themselves were written out — and, in one recipe, saved into your
  records as a label and then matched against. A cleanup is included for rows
  that already have those lines, since the pack that wrote them offers no way to
  delete a row.
- **Nineteen row actions were refused the moment you pressed them**, because
  permission was being looked up under the wrong name.
- **A "Run now" button that could never be pressed.** Some maintenance tasks were
  shown with the control permanently disabled, so you could not ask for a fresh
  result even where you had allowed one.
- **A pattern declared by a pack could hang the process.** Packs can describe
  what a field must look like, and that description is run against whatever is
  supplied — including at the door that accepts messages from outside. Only one
  of the three places that did this was checked. All three are bounded now, and
  the check made when a pack is installed takes the field's declared maximum
  length into account, which is the difference between a pattern that is cheap
  and the same pattern that is not.
- **Pin took a reload to appear**, a column the store cannot sort is no longer
  drawn as a sort control, an empty list and a view that cannot be drawn now say
  different things, and a few detail views were named after the pack rather than
  the service they show.

## 26.9.20 — 2026-09-20

This release is mostly about files and about being called correctly. A recipe
result can now draw a picture instead of describing one; a file made only in
order to be emailed no longer has to be kept forever to be sent once; an import
can be told what to do with a row that changed; and an assistant asking to run
one of your operations can finally see what arguments it takes.

### Added

- **A recipe result can show a file, not just name one.** A step that produces an
  image or a document can render it inline in the result, and a run-scoped file
  can be read back for display without copying it into storage first. A preview
  of a photograph you keep on disk no longer means a second copy of it.
- **Mail attachments can be run-scoped.** Attaching a file used to mean storing it
  permanently, because only a stored record could be attached. A temporary file
  made during a run — a resized copy, a rendered document — can now be attached
  directly and is reclaimed when the run ends. Nothing durable is created, so
  there is nothing to clean up afterwards and nothing to accumulate.
  Permanently-stored files attach exactly as before and are never touched.
- **The send's record says what left.** Every attachment on an outgoing message
  is recorded by name, size and content hash, whichever kind it was. Bytes
  crossing the machine boundary should leave a trace of what they were.
- **An import can be told what a changed row means.** Re-importing a list where
  two rows have been corrected used to report two failures and stop, because
  refusing was the only option. It can now refuse, skip, or overwrite, and the
  result counts each separately.
- **Imports can take a file produced earlier in the same run**, rather than only
  text pasted into the request.
- **Local tools report progress without being asked to.** Long-running local
  programs are watched by sampling the work they are doing, so one that has
  genuinely stopped can be told apart from one that is simply slow. Almost no
  tool announces its own progress, so waiting for them to was never going to
  work. It reports; it never kills anything.

### Fixed

- **Operations now tell an assistant what arguments they take.** Thousands of
  operations described their arguments in their own definitions and advertised
  none of them, so a model asked to call one had to guess names that were sitting
  right there. They are published now.
- **A pattern that can hang the process is refused when a pack is installed**,
  rather than when it is first run against unlucky input.
- **A port change that was accepted but never actually applied is surfaced**
  instead of being left to look as though it worked.
- **A retry delay was returned in the wrong unit**, making a short wait a very
  long one.

## 26.9.17 — 2026-09-17

Almost all of this release answers one complaint: a person who installs Recued
at home has to become a network administrator before anything outside the house
can reach them. The server can now ask the router to open its port, the page
that promised to connect a device finally does it, and moving your server to a
new address no longer destroys the pairings you already had.

### Added

- **Recued can ask your router to open its port.** It discovers the router,
  reads what it says it can do, and requests a mapping for the port it is
  actually serving — the step most self-hosters were previously sent off to do
  by hand in a web interface written in the language of firewalls. There is a
  toggle on the setup step that asks for it.
- **The result is measured, not assumed.** After requesting a mapping, Recued
  connects to the port from outside and tells you what happened. A router that
  accepts the request and maps a different port than the one being served is the
  exact failure this exists to catch, and a claim of success would hide it.
- **A hairpin check, run from your own device.** Most reachability tests run on
  the server, which cannot tell you whether *your* laptop on *your* network can
  reach your server through the router. This one runs on the device reading the
  page. Its verdict expires after five minutes and belongs to the network it was
  earned on, because a verdict that follows you to a different network is worse
  than none.
- **Use limits can refill.** A limit on how many times something may run can now
  reset daily, monthly, or never. It refuses at the boundary rather than quietly
  trimming the request to fit, so you find out.
- **A screen-scale setting** for displays that render Recued too small or too
  large.

### Security

- **Router discovery is treated as an untrusted input.** Discovery works by
  shouting on the local network and using the reply to decide what to fetch
  next, which means whatever answers gets a say in where Recued sends requests.
  Those requests are now confined to a genuine private address belonging to the
  device that answered, so a host on your network cannot use a discovery reply
  to point Recued at something else.

### Fixed

- **Moving your server to a new address destroyed every paired browser.** The
  stored token was sealed against the server's URL, so changing that URL made
  every later use of the token fail to open — by the feature whose whole purpose
  was to let the address change. Tokens are now sealed without the address and
  re-sealed as they are used. If you have been putting off moving your server,
  this is the release that makes it safe.
- **Notifications sent to the app itself reached nobody.** The in-app channel
  published an event that no client was listening for. Sends were recorded as
  delivered and then dropped on the way out, so the logs said the notification
  had gone out while nothing ever appeared — and one shipped recipe used that
  channel by default.
- **A server that was no longer yours kept asking anyway.** When an account was
  unbound, deleted, or bound to a different server, the old server carried on
  checking for a subscription that was never coming back — roughly 288 rejected
  requests a day — and told its owner nothing. It now says so once and stops.
- **Recued could email you a link to an address nothing can reach.** The check
  that decides whether your server is reachable from the internet treated a
  carrier-NAT address as public, so the one-click answer link went out pointing
  somewhere no incoming connection could arrive. A local `.local` name written
  with a trailing dot — the form the URL parser actually produces — was not
  recognised either.
- **Two screens could refresh each other indefinitely.** Reading a board is not
  a reason to re-read it.

### Improved

- **"Connect a device" now connects the device.** The page walked you through
  diagnosing your network and then left you to find the pairing screen somewhere
  else. The diagnosis panel is gone, its three separate check buttons are one
  action, and the finding about exposing your server on the local network moved
  to the page about exposure, where someone looking for it would think to look.
- **Every surface that completes a task now takes the same lock,** so finishing
  the same task from two places at once cannot produce two outcomes.

### A note on upgrading

This release adds one database table, for the router port mappings it now keeps
track of. It adds no columns and rebuilds nothing, so going back to 26.9.15
afterwards is safe: the older version neither reads nor writes that table.

## 26.9.15 — 2026-09-15

Mostly the marketplace packs and the checks that are supposed to keep them
honest — one of which had quietly stopped working. Plus the page explaining how
to reach your server from a second device, rewritten for the person doing it,
and a `doctor` command for when the server will not start.

### Security

- **An OpenAI pack exposed an operation that hands back a newly created API
  key.** `openai-organization-access` included the call that mints a service
  account's API key and returns it in the response body. It was meant to be
  excluded, and the exclusion had silently stopped matching: OpenAI now derives
  that operation's identifier from its summary text, so the name the exclusion
  looked for no longer existed anywhere and the operation shipped with the pack.
  Every one of the 161 lists that name operations this way is now checked, so a
  renamed operation is refused rather than ignored. If you have that pack
  installed, update.
- **The same check now covers lists that do not announce their own failure.**
  The earlier version only guarded lists marked as safety-critical, on the
  reasoning that the rest would break loudly if they went stale. That was wrong
  for the largest group it left out: a stale pagination entry does not break the
  call, it stops reading after the first page and the caller believes that is
  everything.

### Added

- **`recued doctor`** — a diagnosis that still works when the server is down.
  Installing Recued is a terminal task by design, so a shell is the one thing a
  stuck self-hoster reliably has. The individual checks already existed; nothing
  gathered them into one answer.
- **Grouped tables.** A recipe can group a table's rows by a field, and the
  surface showing it decides how that looks.

### Fixed

- **Deleting a connection could leave its data behind.** When the cleanup of
  mirrored data failed, the connection record was deleted anyway — so the data
  it named stayed on disk with nothing left pointing at it.
- **Work you had pre-approved, then missed during an outage, appeared nowhere.**
  An approved run that expired left no trace at all.
- **Recued could put an approval on a channel that cannot reach you.** Being
  approved means being asked without prompting first, so a channel that can only
  answer when you speak to it cannot carry one.
- **Every pack operation that runs a command line now declares the arguments it
  accepts** — all 450 of them. An argument that is not declared is not passed.
- **A pack that could not be proved is treated as a defect rather than a gap.**
  One pack was withdrawn instead of shipping unproved.

### Improved

- **"Use Recued on another device" is written for the person doing it.** It was
  organised around ports, which is the right shape for an operator and the wrong
  one for someone who just wants their phone to work. It now follows the three
  situations people actually ask about — this computer, at home, away — and the
  free routes to a certificate (Tailscale, Caddy, or bring your own) are steps
  you can follow rather than a phrase to go look up.

### A note on upgrading

This release changes no database schema — no new tables, no new columns, nothing
rebuilt. Going back to 26.9.14 afterwards is safe, with none of the caveats the
last release carried.

## 26.9.14 — 2026-09-14

Three threads that turn out to answer the same complaint from different sides:
the assistant could read your world but never add to it, reminders you set here
never actually reached you, and the screens that explain both were written for
the people who built them.

### Added

- **The assistant can put things in, not just read them back.** It can create a
  task, a commitment or a booking, and mark one done, reschedule it or rename
  it. Until now it could only tell you what was already there.
- **It can add to your calendar — and it stops to ask first.** Creating or
  changing a calendar event is the first thing the assistant does that
  deliberately pauses for your approval instead of acting.
- **Attach files from the cloud accounts you have connected**, not only from
  the device in front of you. Where a file came from is remembered, an
  attachment survives a retry, and previews are shared between your files and
  your chats. Deleting a file no longer takes a conversation's copy with it.
- **Choose what you are notified about, and how far ahead.** Tasks,
  commitments, bookings and calendar events each carry their own setting, so
  you can ask for a day's warning on one and an hour on another — or turn one
  off entirely.
- **Quiet hours.** One window and one switch: nothing reaches you inside it,
  and you get a summary of what happened when it ends. Approvals can be let
  through if you would rather be interrupted for those.

### Fixed

- **Reminders you set in Recued never reached you.** A task or commitment with
  a deadline you typed here told nobody. The deadline was recorded and the
  settings screen offered controls over it, but there was nothing on the other
  end. All four kinds now notify you, and a restart no longer makes Recued tell
  you the same thing twice.
- **The setting for how far ahead you are warned could not be opened.** The
  behaviour shipped and worked; nothing in the interface could change it, so it
  quietly stayed at its default for everyone. A setting you cannot reach is the
  same as no setting.
- **A missed schedule now says which one is waiting and how late it is**,
  rather than only that something was missed.
- **An unattended automation that fails now says so and stops**, instead of
  failing on a timer indefinitely.

### Improved

- **Quiet hours runs on a clock your server declares, rather than one it
  guesses.** A window like 22:00 to 07:00 means nothing without a zone, and a
  laptop crossing an ocean should not move it. You set the zone once; the panel
  previews both clocks with their dates and links you to where it is changed.
- **Plain English across more of the interface** — the recipe editor,
  connection setup, and a good deal of jargon an earlier pass walked straight
  past.
- **A board is created by the first submission that declares it**, whoever
  wrote the recipe owns its tag, and the description stays editable after it is
  first published.
- **Work you create leaves a trail you can follow**, and the calendar Recued
  keeps for you now says whose it is by name.

### A note on upgrading

This release adds tables and columns, and rebuilds one of them. The upgrade is
unattended and copies every row forward. Going back to 26.9.10 still works,
with one caveat: a board published from a recipe — new in this release — stores
something the older version's schema does not expect. If you think you may want
to revert, do it before publishing a board that way.

## 26.9.10 — 2026-09-10

Three things this time. Recued now keeps a short running summary of what a
conversation is about, and — this is the part that was missing — you can read it
and clear it. Automations you trust can be approved once instead of asking you
every time. And you can answer an approval out loud.

### Added

- **You can see what Recued is carrying in a conversation.** It keeps a short
  running summary so it does not lose the thread over a long chat. Until now that
  summary was invisible and disappeared whenever the server restarted. It is now
  saved, encrypted, survives a restart, and is shown in the chat — and there is a
  button to clear it if it has picked up something you would rather it forgot.
  It is on by default, and one setting controls it.
- **Approve an automation once, instead of every time.** If you trust a
  particular automation to do a particular thing, you can say so up front, with
  your own limits on it. Recued still asks about anything outside what you
  allowed. It also warns you if two automations are about to do the same thing,
  rather than quietly doing it twice.
- **Answer an approval by voice.** You can deny something by speaking. Approving
  still needs a tap — saying yes by accident should be harder than saying no.

### Fixed

- **A daily limit could switch itself off permanently.** Once it had been hit,
  the only thing that would have reset it was the request it was refusing, so it
  stayed stuck. It now resets on time.
- **Long conversations are summarised more carefully.** What you actually typed
  is always kept; only Recued's own notes get compressed. If a summary cannot be
  made shorter it is skipped rather than run for nothing, and if it fails near the
  end of a reply the reply stops and says so instead of quietly continuing with
  less than it should have.
- **A restart shows what was running.** Work that was in progress is no longer
  invisible afterwards.
- **A round of background work where every item failed no longer reports
  success.**

### Improved

- **Recued checks once whether AI is available at the start of a background
  round**, instead of rediscovering it item by item.

## 26.9.5 — 2026-09-05

You can now sell through Paddle and Lemon Squeezy, not just Stripe. The other
half of this release is about Recued's memory in a conversation: it was throwing
away the results of its own tools and then, a few messages later, redoing the
work or quietly making something up instead. It now keeps them, and knows they
are there.

### Added

- **Paddle and Lemon Squeezy as payment providers.** Subscriptions, one-time
  passes, refunds, and the customer lifecycle, alongside the Stripe support that
  already existed. Your product catalogue seeds the tiers, so you set prices
  where you already set them. Settings → Seller is now a set of separate pages
  rather than one long form, and each one has its own address you can link to.
- **Writing an email with Recued's help.** Ask it to rewrite a draft and it
  changes the body only, never the recipients or the subject, with an undo that
  is safe even if you have kept typing. Drafts survive a send that fails, and
  Recued tells you up front if no mailbox is set up to send at all.
- **Your server tells you when an update finished** — and when it recovered
  itself after a bad one, rather than leaving you to notice.

### Fixed

- **Recued stops forgetting what its own tools just told it.** Results from
  tools it ran were not being kept, so a few messages later it could not look
  back at them. In testing it would re-send a message with different wording
  while its own notes said "same as before". Results are kept now, tied to the
  request that produced them, and Recued is told they are available.
- **Long conversations are trimmed sensibly.** Recued was deciding what to drop
  without actually knowing how much the model could accept — it now learns each
  model's limit. If it cannot trim enough to fit, it says so and stops instead of
  sending something that will fail, and when it refuses it tells you what you can
  change.
- **Search returns fewer irrelevant things.** A word that appears in almost
  everything was pulling in almost everything; those words are now ignored rather
  than everything being cut off at an arbitrary number.
- **A pack that can no longer run tells you at startup**, with a link straight to
  it, instead of only writing a line in the log.

### Improved

- **The documentation is rewritten.** All 36 pages, in plain English, and
  organised around the address you actually use. Two install methods that were
  described but did not exist yet — a container image and one-click VPS setup —
  have been removed until they do; a documented path that is not there is worse
  than no documentation, because you only find out at the point of trying it.

## 26.9.3 — 2026-09-03

Recued can now stop a job it started for you. Ask it to run something, change
your mind, and say "do this instead" — until now the new thing started and the
old one kept going, so "instead" quietly became "as well". Alongside that: if
you started your server the way the setup instructions tell you to, there was no
supported way to upgrade it. That is fixed, and so is a search that was getting
worse the longer you talked to it.

### Fixed

- **`recued stop` can stop the server Recued actually starts.** A server run with
  `recued serve` — what the startup banner prints, and what start-at-login uses
  on both Linux and macOS — left no process file behind, so `recued stop` could
  not see it. That closed a circle: the installer refuses to upgrade a working
  install and points at `recued update apply`; `apply` refuses while a server is
  running and points at stopping it; `stop` could not stop it. If you had no
  browser tab paired, there was no way through. `stop` now finds the running
  server the same way the updater already did, and tells you if start-at-login
  will bring it back.
- **`recued status` answers about your server, not about a port.** It asked
  whether *anything* was answering on the port it was given, so a second server
  on the same port looked like yours, and your own server could be missed if it
  had bound a different one.
- **Search stopped requiring every word.** Asking Recued to recall something
  only matched when *every* word in your question appeared in the same record —
  so the more you said, the less it found. On a fixed set of records where two of
  the words always matched, five-word questions found nothing at all. Longer,
  more natural questions now work rather than working against you.
- **Chat setup steps and a messaging gap** left over from the previous release.

### Added

- **"Stop that" works.** Recued can end a run it started, so redirecting it
  mid-task no longer leaves the first job running against your accounts.
- **A startup warning when an installed pack can no longer run.** Some older
  packs declared their command-line steps in a form Recued no longer accepts.
  Nothing looked wrong at startup and the first sign was a step failing at the
  moment you wanted it — your server now tells you at boot, and names the pack,
  instead of leaving you to find out.

### Improved

- **A step with no time limit can no longer also be unwatched.** Removing the
  deadline from a long-running command left nothing able to notice it had hung —
  it would simply run until you spotted it and stopped it by hand. A step without
  a deadline must now report progress, so a stall is detected either way.
- **Release publishing** verifies its own bookkeeping more carefully: a
  successful publish no longer leaves its internal lock held, and the check that
  compares the published source against this one no longer trips over which
  machine built it.

## 26.9.2 — 2026-09-02

This release is about what happens when an update is interrupted. Power loss, a
reboot, a closed terminal — anything that stops a server halfway through
replacing itself. Previously some of those moments could leave a machine that
would not start, with the version it came from already consumed. That is now a
transaction: the next start either finishes the swap or undoes it, before
anything else loads. Updating on Windows got most of the attention it was owed,
and updates no longer expire.

### Fixed

- **An interrupted update leaves a server that still starts.** Replacing the
  program means moving two files that have to match — the executable and the
  database engine it was built against. If the machine died between them, you
  were left with a mismatched pair that boots, looks healthy, and fails the
  moment it opens your data, with nothing to go back to. Both halves now move
  as one step, and a server that finds a half-finished swap completes or
  reverses it before it loads anything.
- **`recued update rollback` works on Windows.** It looked for the previous
  version under a filename without `.exe`, so it reported "no previous binary"
  and left the new one running — on the one platform that has no service manager
  to fall back on. Rolling back from a stopped server also no longer depends on
  the component that may be why you are rolling back.
- **Rolling back the server rolls back the app with it.** An update replaced the
  bundled web app and removed the backup as soon as the new one landed, so a
  rollback put an older server behind a newer interface — a pairing neither half
  expects.
- **Updates stop expiring.** A release feed carried a freshness date, and past it
  your server stopped being offered updates and the installer refused to install
  at all, even though the release was signed, current, and the newest one
  available. A feed that has simply not changed and a feed someone is holding
  still look identical from the outside, and the only response available was to
  refuse the newest release anyone has. Downgrades are still refused, which was
  always the part doing the work.
- **Installing on Windows with `-Channel edge` failed outright**, and a re-install
  could put an older version over a newer one. The Windows installer now resolves
  a channel the same way every other part of Recued does, refuses a downgrade,
  and applies the same manifest checks the Linux and macOS installer has had:
  it will not accept a replayed feed, a manifest from a newer format it cannot
  read, or bytes that do not match what was signed.
- **A failed install no longer destroys the install you had.** An upgrade that
  failed partway could leave you with neither version.
- **Running two servers on one machine no longer confuses an update.** Update
  state was tracked per database rather than per machine, so a second server
  could act during the first one's update, and a feed one had already refused as
  a replay could still be accepted by the other.
- **If you run Recued from source, an update from the web interface could
  overwrite the program you launched it with.** It now refuses instead.
- **Settings → Updates asks about the release you actually read about.** If a
  newer one is published while the page is open, it tells you and asks again
  rather than installing something you did not agree to. Applying an update
  reports progress and its real outcome, and a reply lost to the restart is
  recovered rather than leaving the page guessing. On Windows, where start-at-
  login is not a service manager, the page now says so before downloading
  anything instead of stranding a stopped daemon.

### Added

- **A server that cannot start at all is put back automatically.** Until now the
  safety net counted failures inside the server, which cannot help if the new
  version never runs — a truncated download, the wrong architecture, a missing
  system library. Installing now also writes a small supervisor that sits
  outside the program, is never replaced by an update, and hands the decision to
  the previous version, which is known to work because restoring it is the whole
  point.
- **A snapshot before an update that changes the database.** The first start on
  a release that migrates your data now records the state it came from, so a
  rollback can restore the data as well as the program. If there is no snapshot
  to restore, the rollback is refused rather than performed halfway.
- **Same-day fixes.** Versions are dates, which allowed one release per day. An
  urgent fix can now ship as a fourth number — 26.9.2.1 — on the same day as the
  release it repairs.

### Improved

- **What a release proves about itself before it is published.** Every
  downloadable file is now checked to be a real executable of the right shape for
  the platform it claims, to carry the exact version the release is labelled
  with, and to have been run and exercised on the machine that built it. Docker
  images are verified on both architectures rather than only the one doing the
  publishing, and a release is signed against the source it was built from.

## 26.8.31 — 2026-08-31

The update button stops telling you it failed when it did not. Applying an
update from Settings → Updates reported a failure on every real update, because
the request timed out in the browser after 30 seconds while the server carried
on downloading and finished the job perfectly well. The outcome was right and
the message was wrong, which is a bad combination — you were likely to retry a
144 MB download, or give up on a server that had already updated itself.

### Fixed

- **The in-app update reports what actually happened.** The server now accepts
  the request immediately and reports progress and the outcome as it goes,
  rather than making the browser wait for the whole download. If your server is
  older than this release, the page still handles it the old way — and it no
  longer gives up after 30 seconds, so the false failure is gone either way.
- **One database location, instead of wherever you were standing.** The default
  was relative to your current directory, so running the server from two
  different folders quietly created two different servers. On a real machine
  this produced three separate installs in twenty-five minutes. There is one
  standard path now, and an ambiguous case is refused rather than guessed.
- **`recued status` and `recued stop` no longer say "not running" about a
  running server.** They read a file that only exists when the server was
  started in the background, so a server started in the foreground — which is
  what the setup instructions tell you to do — looked stopped to both.
- **Start-at-login on a headless Linux server.** Running as root now installs a
  boot service rather than a login-session one, and the credential store refuses
  to seal a server's keys to a login session that will not survive a reboot.
- **A weighted-forecast figure that was 100 times too small.** Three HubSpot
  recipes divided a probability by 100 when it was already a fraction — an
  812,700 pipeline reported as 5,836.

### Improved

- The build now checks that the packaged database engine matches the runtime it
  ships with, instead of only checking that it is present. A mismatch produces
  the worst kind of build: it starts, looks healthy, and fails the moment it
  opens your data.

## 26.8.30 — 2026-08-30

Mostly things that existed and did nothing. The public metric boards had no
boards in them, so every submission was rejected. The publisher handle you need
to appear on one was charged for in code and free in the pricing — which made
publishing a Pro feature by accident. Both are fixed, and the boards are live.

### Fixed

- **The metric boards accept entries now.** The surface was built and deployed
  with nothing behind it: no boards existed, so every server that submitted was
  turned away. Six are live — autopilot, economy, toolmaker, waved through,
  burst, throughput.
- **A publisher handle is free, as the pricing has always said.** Reserving,
  changing or transferring one returned "Pro subscription required". Since a
  board entry needs a handle, that quietly made publishing Pro-only. Pro still
  buys what it always bought: the DDNS subdomain and the certificate.
- **Uninstall now tells you to stop the server first.** Since the installer
  started running your server for you at install time, removing the files
  without stopping it left your system trying to restart a program that was no
  longer there. The instructions name the right command for how your machine
  actually starts it — which is not the same command on every platform.
- **Smaller reporting honesty fixes on the boards**: a rank of zero is not a
  rank, "1 participants" is not a count, a rejected entry is no longer counted
  as a successful one, and "send now" says what it did rather than promising a
  schedule.

### Improved

- **Searching across connected services fans out by default.** Ask for
  something and it looks everywhere it can; naming a connection narrows *where*
  it looks, and a filter narrows *what* it looks for. Where a general tool
  already searched more widely than a service-specific one, the narrower
  duplicate was removed rather than left to shadow it.

## 26.8.29 — 2026-08-29

If you installed Recued from a released binary, updates have never actually
completed. The update downloaded, verified, and swapped correctly — and then
the server, on booting the new version, could not recognise it as the one it
had just staged. It counted each healthy start as a failed one and rolled you
back to the previous version on the third restart. Every fix we have shipped
since the update system landed could be applied and could not stick. This is
the first release that can deliver itself.

Two other things that had never worked are fixed with it: `recued start`, and —
on Windows — start-at-login, which is built on `recued start`.

### Fixed

- **Updates now stick.** The server read its own version through a build-time
  constant that was never substituted, so it reported itself as `unknown`,
  never matched the release it had staged, and treated every successful boot as
  a failed one. If you applied 26.8.28 and later found yourself back on
  26.8.27, that is why. Nothing was at risk — the fallback was the previous
  working version — but the fix could not reach you.
- **`recued start` works.** In a released binary it launched the server the way
  a development checkout does, by handing a source file to a toolchain that
  only exists in one; on a machine that installed the binary there is nothing
  there to run it. It reported success and `recued status` then said `stopped`,
  truthfully.
- **Start-at-login on Windows.** It is built on `recued start`, so it had never
  worked either. macOS and Linux were unaffected — they run the server directly.
- **Opening a result from search did nothing.** No navigation and no error.

### Added

- **Search your own data without asking the AI.** One query across mail,
  calendar, files and webhooks, grouped by where each result came from rather
  than blended into one ranked list. It also finds installed packs and the
  capabilities inside them. Recued's premise is that the AI is optional, and
  until now searching your own warehouse was the one thing that required it.
- **Ask how Recued itself works.** The assistant can now answer setup and
  concept questions from the documentation the server ships, instead of
  guessing. Recued is not public, so a model has no prior knowledge of it — and
  an invented menu path reads exactly like a real one.
- **A simpler first run.** On a new install the server now starts under your
  system's own supervisor immediately, and setup is:

  ```
  recued pair      # prints a pairing code and a link
  ```

  Previously you ran a server in a terminal, paired, and were left to work out
  how to hand it over to the thing that starts it at login. If you install with
  start-at-login turned off (`RECUED_AUTOSTART=0`), nothing changes for you —
  there is no supervisor to hand off to, so running it yourself is still the
  whole story.

### Improved

- **Dates you write in your own words are no longer rejected.** Writing
  "14 October 2026" and having the assistant use `2026-10-14` was treated as an
  invented value, with advice to run a step that did not exist because the date
  came from you.

## 26.8.28 — 2026-08-28

`recued start` — the command the installer prints as the way to run in the
background — has never worked in a released binary. It reported that it had
started, and `recued status` then said `stopped`, truthfully: the process it
launched was already dead. This is the same shape as the three faults 26.8.27
fixed, and it survived for the same reason. The daemon launched the server the
way a source checkout does, by handing a TypeScript file to a toolchain that
only exists in a development tree; on a machine that installed the binary,
there is nothing there to run it.

Running from source was never affected, and neither was start-at-login — the
macOS and Linux service units run the server in the foreground, so a machine
set up by the installer has been starting correctly all along. If you hit this,
`recued serve` was the way through it.

This release also stops the class from shipping again: the publish now boots
the actual artifact, opens it in a real browser, and pairs to it — through both
`recued serve` and `recued start` — before anything is signed.

### Fixed

- **`recued start` could not start anything.** The packaged binary now
  re-executes itself to run in the background, and lands in your realm's
  directory rather than wherever the command was typed — a restart could
  otherwise have opened a different database.
- **A failure reaching your own server is no longer blamed on the browser.**
  26.8.27 taught Recued to recognise a connection the browser itself refuses;
  the test it used was also true for `127.0.0.1`, which browsers permit, so
  local failures were attributed to the wrong cause and the real one went
  unreported.
- **Search results in a conversation could not be put back in order.** Results
  come back by relevance, which is right for retrieval, but they carried no
  date — so a negotiation arrived scrambled, and in a negotiation the order is
  the meaning: the refusal that provoked a counter-offer reads as terms if you
  cannot see that it came first.
- **Neighbouring messages followed one side of a conversation, not both.** The
  walk was scoped to whoever sent the message you started from, though it was
  described as following the correspondents. Anchored on their message it
  missed your own out-of-thread reply; anchored on yours it pulled in unrelated
  mail you had sent to other people. It follows the pair now.
- **A file search that found nothing now says why.** When several search terms
  match different files but no single file matches them all, the result reports
  that instead of a flat "nothing found" — which was hiding files that were
  plainly relevant.
- **Scores no longer disagree with their own breakdown.** An overall score
  defined as the average of its criteria was being written before the criteria
  were, so the model had to make the terms agree with a number it had already
  committed to.

### Improved

- **The model gets somewhere to work before it answers.** Responses are
  structured so reasoning is written before the answer rather than after it,
  which matters for questions whose answer is derived rather than stated — a
  price that only follows from a discount and a quantity mentioned several
  messages apart.
- **Setup steps stop disappearing after your first chat.** The cards for
  connecting an account and adding a model described exactly what you had not
  done yet, and retired themselves the moment any conversation had a message.

### A note on Chrome 149 and local servers

Chrome now asks permission before a page on a public site may reach a server on
your own machine, `127.0.0.1` included. Pairing the hosted webclient at
`app.recued.com` to a server on your desktop needs that permission granted; if
it is denied, the request fails before it leaves the browser and the pairing
screen can only report that it could not reach the server. This is the browser
asking, not Recued — a server on the same machine you are browsing from is
exactly the case the permission exists for.

## 26.8.27 — 2026-08-27

If you installed Recued from a released binary, it could not be paired to — at
all, since the binary channel opened on 31 July. It booted, printed a pairing
code, served its health endpoint and the webclient, and then silently dropped
every WebSocket connection. It also could not update itself out of that state,
and it never installed the webclient in the first place. Three separate causes,
all of them living only in the packaged binary and none visible to a test suite
that runs from source. This release fixes all three, and adds the build gates
that would have caught each one.

Running from source was never affected.

### Fixed

- **Released binaries had no WebSocket server.** The socket library was loaded
  in a way the bundler could not see, so it was never packaged; at runtime the
  server fell back to a stub that closed every connection without a reply. A
  closed connection with no reply is indistinguishable from an unreachable
  machine, which is why it presented as "can't reach your server" about a
  server that was running fine.
- **Updates could never download.** The updater's size limit was smaller than
  every binary published — three of four platforms refused their own release
  before a byte was transferred. Both the in-app update and the CLI were
  affected.
- **The installer never fetched the webclient.** `/webclient` returned 404 on
  every fresh install, on every platform, while a server that self-updated
  acquired one — so it appeared only after an update, never after an install.
- **A socket your browser refuses now says so.** Opening an insecure `ws://`
  connection from a secure page fails identically to an unreachable host, so
  every surface blamed the server. Recued now recognises the browser's own
  refusal and tells you what to do about it.
- **Pairing.** A restarted server offered `Pairing code: null` with no way to
  mint another; the banner claimed 15 minutes for a code that lives a week;
  `recued pair` could not list the loopback address you are most likely to use;
  and a connection failure mid-pair left the screen spinning instead of
  reporting.
- **Mail search results now show the part that answers the question.** The
  indexed text led with the from/to/cc addresses, and a search snippet is a
  fixed-size window of words around the match — one address alone is four
  words, so the window frequently closed just before the sentence you were
  looking for. Subject and body come first now. What matches and how results
  rank are unchanged; only what you are shown moved. Your mail index rebuilds
  itself once on the first start after updating.
- **A fresh server no longer probes DNS for a provider it does not have**, and
  several hostname and certificate paths stopped referring to a zone that had
  moved.
- **Search in your own languages.** Message indexing corrupted non-English
  input and was inert for five scripts; unspaced scripts (Chinese, Japanese,
  Korean and others) now get a real index. `file.search` was listed as
  available and returned nothing on every turn, then matched only a bare
  filename as a single literal phrase; it now matches name and path and reaches
  declared remote sources.

### Added

- **`recued update apply` and `recued update rollback`**, for a stopped server.
  The in-app updater runs over the WebSocket, so a fault in that layer takes
  the updater with it — as one did. The CLI refuses while a server is running
  and points at the surface that can restart itself, and it verifies signatures
  exactly as the server does, keeping the previous binary for rollback.
- **Start at login, on by default** on macOS, Linux and Windows — opt out with
  `RECUED_AUTOSTART=0`. Without it the server stops when its terminal closes
  and an update cannot restart it for you. It gives you a supervised server,
  not necessarily an unattended one: a passphrase-sealed keyfile still waits
  for `recued unlock`. Headless Linux needs root for a boot unit.
- **Install documentation in this repository.** The README and INSTALL.md now
  cover installing a release and every option, instead of sending you to build
  from a clone.

### Changed

- **Re-running the installer over a running server now tells you it is still on
  the old binary.** Replacing a file does not change a process already running,
  and nothing here restarts it — so it prints the command your server is
  actually running rather than a generic one that could point it at a different
  database.

## 26.8.26 — 2026-08-26

Mostly about what the AI can find. A chat turn now starts with an index of what
your own stores actually contain, so the model asks for things that exist
instead of guessing at names — and when an answer is truncated, the record that
CORRECTS a fact is no longer the one that falls off the end. Alongside that,
the first numbers Recued keeps about itself, and they are yours before they are
anyone's.

### Added

- **A pre-seed index of your own data, on by default.** Each turn opens with a
  generated index over the read stores the model can reach, ranked by which
  terms actually discriminate between your records rather than by a generic
  word list. It declares its own partiality — an index that quietly omits
  things teaches the model to trust it exactly where it should not. Disable
  with `RECUED_CHAT_INDEX=0`.
- **Relative navigation.** Mail and recall take `near_id` with next/prev, so
  "the message just before that one" is a lookup rather than a re-search.
- **Thread neighbours, to reach the answer that matches nothing.** The reply
  that corrects a fact rarely repeats its wording — "actually Ridgeway is 90
  days" contains neither "renewal" nor "notice". Search now reaches along the
  thread to find it, and labels partial matches instead of hiding them.
- **Your own numbers.** A `#stats` surface and a `metric.read` rpc over the
  pair connection show what your server has been doing. Publishing any of it is
  a separate, bounded, revocable grant, and the publish dialog shows the
  complete payload before a byte of it leaves.
- **A global Run palette** in the webclient, plus consistent hierarchical
  navigation and continuity when previewing lists.
- **macOS builds enter the release chain.** Both triples are built, signed with
  a Developer ID and boot-tested before staging.

### Changed

- **A correction must survive truncation.** Results carry a recency floor, so
  trimming a long result set can no longer drop the newest record — the one
  most likely to be the correction — and the model is told when truncation
  happened rather than being handed a short list that looks complete.
- **Empty results relax over terms the index actually holds** instead of
  returning nothing and letting the model conclude the data is absent.
- **A turn that answers without looking earns one guided retry**, and the
  absence detector now recognises "I don't have a stored preference" as the
  claim it is.

### Fixed

- **A peer could forge an answer verdict.** The check was a substring match
  over text a peer supplied, so peer-controlled content could satisfy it.
- **`near_id` was rejected by the argument allow-list**, so relative navigation
  dispatched nothing at all — the feature was present and unreachable.
- **The admin dashboard's stats query could not succeed against any database.**
- **Thread follow-up was undiscoverable**, and the list path returned no bodies.
- **The installer picked the wrong macOS build from a translated shell.** On
  Apple Silicon `uname -m` reports the shell, not the machine, so running the
  installer under Rosetta fetched the x64 binary — which works, slower, on a
  translation layer Apple is winding down. It now detects that and installs the
  arm64 build, saying so.

## 26.8.24 — 2026-08-24

Meetings are the theme. A meeting can now be prepared from what your projects
already know, and what you type afterwards becomes work rather than a note you
will not reread. Alongside that, two things that had been quietly wrong for a
while: approvals arrived with no sense of which were urgent, and nothing
anywhere told you what an AI call had cost.

### Added

- **A meeting can be prepared from your own project context, and its outcome
  becomes work.** Recued reads what your projects know before the meeting, and
  turns what you write afterwards into the tasks and records that follow from
  it. Cal.com bookings drive it end to end, including meetings Recued's
  calendar never saw — an ad-hoc conversation gets the same preparation as a
  booked one.
- **Every provider call reports what it spent.** A run's audit entry now
  carries the usage it accumulated, housekeeping reports spend per task, and
  the LLM gateway accounts for what it consumed on a caller's behalf. A synced
  plan can state a limit at all, and one without a limit says so instead of
  showing a blank.
- **The approval queue behaves like a queue.** Oldest first, how long each has
  been waiting, and when one expires. A notification names the recipe behind
  it, so an ask is identifiable before you open it. An automation you trust can
  be told yes once and keep that answer.
- **`recued pair` works.** The pairing code is shared between processes now, so
  the code the CLI prints is the code the server will accept — previously each
  process minted its own and the printed one was refused.
- **The Browser Bridge has a Chrome Web Store submission bundle**, with
  `/bridge` and its terms published on the site.

### Changed

- **A recipe that only notifies you no longer asks permission first.** Being
  told something is not an action on your behalf, and treating it as one taught
  people to approve without reading.
- **Tool search returns every match.** The 5- and 20-result caps are gone; a
  model asking what it can do now sees the whole answer rather than a
  truncation it cannot detect.
- **The install now states the server's timezone** and how to change it —
  schedules are interpreted in it, so it should not be something you infer.
- **The step-context ceiling rises from 10 MB to 50 MB**, sized from the
  constant its tests read rather than a number repeated in both places.
- **`user_entitlements` is retired.** It only ever reported `free` — including
  to a paying account — so every reader was better served by the source it
  should have consulted.

### Fixed

- **An address sent to an AI leaked its postcode.** Aliasing replaced parts of
  an address individually, so the pieces that survived were enough to locate
  it. A whole address is now aliased as one unit that carries only its region.
  Known contacts are aliased in tool results too, not only when the turn
  surfaced them directly, and Cal.com attendee details are protected before
  they reach a model.
- **Peer-to-peer was dead on the main branch** — ten defects, none of which any
  test was red for. A colleague can now join a shared project before their own
  server is ready, and reading your own day no longer routes through a peer's
  door to fetch what is already local.
- **A run held for approval reported itself as failed.** It is waiting, and now
  says so.
- **One unpreparable booking starved every booking behind it**, so a single bad
  record stopped the queue rather than being skipped.
- **A meeting transcript never reached the model** it was gathered for.
- **The grounding gate accepted its own refusal as evidence** and rejected two
  values a model could legitimately hold, including a phone number written the
  way a person writes one.
- **Windows installs were uncounted** because the installer sent no User-Agent,
  and the "Total installs" figure counted marketplace content rather than
  servers.
- **Autostart could promise a start it would then withhold.** It now refuses an
  unconfigured realm outright and the installer tells you to pair first.

## 26.8.19 — 2026-08-19

Housekeeping, mostly, and the honest kind: several things this distribution was
telling you were either internal noise or quietly wrong.

Seven built-in recipes were displaying an internal tracking tag in their names —
"Today (D-145 PA10)" and friends. That tag was in the marketplace listing, the
recipe list, and the tool catalog the assistant reads. It is gone. Existing
installs keep the old label until the recipe is reinstalled, because the packs
that ship these pin them by version and bumping that would strand every
reference; new installs are clean.

The public source no longer carries the operator's own environment. The cloud
apex used to be a constant in this source with a runtime hostname check to swap
onto a mirror — a branch nobody running their own server can take, naming a
domain nobody running their own server can reach. It is configuration now
(`RECUED_CLOUD_APEX`, and a build define for the webclient), so what you read is
the deployment you actually get. A handful of comments that described the old
behaviour were corrected along with it.

Recipe grants finished landing. The access axis added in 26.8.18 now has its
remaining pieces: the seeding rule is pinned at both ends, chat applies the same
recipe-preferred suppression the MCP door always has, and the boundary is
covered end to end — a granted recipe may reach an operation whose own grant is
revoked, and a recipe it pairs to may not.

Also: a run that refused every item no longer reports itself successful, a
visitor is told when a public door runs AI before they use it, and the test
suite defaults to the process pool it always needed — the thread pool crashes
this suite outright, which had been rediscovered more than once.

## 26.8.18 — 2026-08-18

This one is mostly about being told the truth. A recipe becomes something you
grant rather than something a pack install implies on your behalf, so what an
agent may run is a list you can read and change. Alongside it, a run of fixes to
the part of chat that reads a model's reply — several shapes of tool call were
being dropped silently, and a turn nobody could read was still reporting itself
finished.

### Added

- **A recipe is now a grant of its own.** Installing a pack used to decide, by
  itself, which of its recipes an agent could reach. `recipe` joins the grant
  kinds, Contracts → Owner → Recipes gives each one a switch, and the install
  screen discloses in advance which recipes it would enable — resolved on your
  server, not guessed by the client. The access ceiling you pick at install time
  is what seeds the grants, so the narrow choice stays narrow.
- **Diagnostics name which gate refused an observation.** Five separate readings
  of the same behaviour were wrong before this existed: a refusal looked
  identical whichever rule produced it. It now says which one.
- **A connection can be tested, and its wire role is detected rather than
  declared.** Settings gets a Test connection button, and the role a provider
  speaks is read off the wire instead of being a field you have to get right.
- **A free-tier provider states what it does with your data** before you route
  anything through it.

### Changed

- **The chat tool loop is a little longer and cheaper to spend.** The main-turn
  ceiling goes from 8 to 10, and a round that only searched for tools no longer
  charges against it — discovery is not work. Tool search is queried in plain
  English.
- **Recipe authoring derives what a guard requires** instead of asking every
  author to remember it, and the validator stopped warning about 28 recipes that
  were fine.

### Fixed

- **The install screen's recipe disclosure had no caller.** The preview shipped
  complete — the rpc, the server handler, the renderer, the risk-scored access
  picker — and nothing called it, so the dialog never showed which recipes an
  install would enable and the access ceiling always fell back to the flattest
  option. One layer down, the composer was never handed what it needed to
  answer, so even a call that arrived would have reported "could not be
  determined" for every recipe on every real server. Both layers were green
  throughout: the tests called the pure functions directly, and the server suite
  supplied a dependency the composition root did not. Paired with a server older
  than this release, the dialog degrades to exactly its pre-disclosure surface
  rather than failing.
- **Tool calls the model really made were being dropped.** A bare native
  tool-use block dispatched nothing at all, silently. Reading now covers every
  shape a model emits, and refuses the one that is only an echo of a call
  already made.
- **A turn that could not be read no longer reports `completed`.** It says so,
  and earns one guided retry — including when the unreadable output is the first
  one, which was the case the earlier fix missed.
- **Every bundled recipe lost its grant on each boot.** The corpus seed rewrote
  them at startup, which also cost 1.7 seconds of every boot.
- **The Back button works from Settings.** The rail switched pages without
  writing an address, so Back left the section entirely rather than returning
  through it.
- **An owner's decision is joinable to what it decided about** in the audit
  trail, which it was not before.
- **`npm run build` failed on a fresh clone of this repository.** A Pro DDNS
  drive under `backend/server/src/dev/` imports `miniflare`, which only ever
  reaches the private tree through a workspace this distribution excludes — so
  the file shipped without its dependency and the build stopped at TS2307. The
  drive is omitted from the export now. It also means the `npm run ci` gate in
  INSTALL.md could not have passed for anyone who cloned; it can now.
- **Four dependency advisories cleared** — a `deepmerge-ts` pin (no upstream fix
  exists: the current html-to-text still requires the affected major), a
  lockfile-lagged `nanoid`, and esbuild moved to 0.28, which also collapses
  three copies of it in the tree into one.

## 26.8.17 — 2026-08-17

A large release, and most of it is about work you already have somewhere else —
documents in OneDrive or SharePoint, a spreadsheet used as a customer list, a
question that needs answering from Teams. Alongside it, a door can now be told
to stop asking, which is what makes a service desk usable at all.

### Added

- **Recued reaches Microsoft Teams, and a Teams ask can be answered by
  typing.** Enrolment runs the OAuth dance in the app rather than sending you
  to a config file. The typed answer is not a nicety: a server on an office LAN
  cannot be reached from a link by design, and Teams cannot deliver a button
  press back to a server that polls — so the message carries both the link and
  the options, and neither is a fallback for the other. The matcher that reads
  your reply is deliberately unhelpful: several things a smarter one would
  obviously do are refused, because the failure it must never have is approving
  something you did not.
- **Documents you already store can be read, not just listed.** A file source
  used to sync only metadata, so a OneDrive or SharePoint document could be
  seen and never opened. Its bytes now reach a converter — and the same path
  serves a synced Dropbox, Box or Notion document. A **Microsoft document
  reader** pack uses it.
- **A spreadsheet becomes answerable.** Look a row up in an Excel workbook and
  get an honest miss rather than an invented one. The thing that actually
  unlocked this was searching your own drive for a file: every Excel operation
  needed two opaque ids, and the only way to get them was to read them by hand
  first.
- **CSV search that works on a fresh machine.** Filtering a CSV used to require
  Python tools you had to install, so a feature could arrive from the
  marketplace and then not run — the worst shape a failure can take. CSV is a
  format we can own, so it moved into the server itself. Converting a
  spreadsheet to CSV still uses an outside tool, deliberately: that one is a
  real project, not a hundred lines.
- **A queue desk** — take a number, see how many are ahead, staff take a
  counter. It fits a bank (types × counters) and a restaurant (table sizes, no
  counter) without being told which. What a business asks a visitor for is left
  open, and no no-show policy is baked in.
- **Fleet Money**, for dispatching a job to a worker and settling it: the job
  carries what it was agreed to be, the worker answers by replying, and the
  money never sits with the worker.
- **Start Recued when you log in** — opt-in, on Windows, macOS and Linux. What
  it installs depends on the machine, because that choice decides whether the
  server can unlock its own keys: a login entry where your keyring is involved,
  a boot service only where nothing needs unlocking.
- **A tool that prints can capture to a file** instead of only to its output.

### Changed

- **A door can be told to stop asking.** A reception visitor or a delegated
  token is held to read-only, so every write waits for you — which makes a
  queue desk unusable, since you would approve every ticket. You can now
  confirm once that the operations you just saw may run without asking, per
  door. It is bounded: destructive and administrative actions still ask, every
  door behaves exactly as before unless you opt it in, and the confirmation is
  part of what the audit trail records.
- **Every token issued to an outside caller now carries a contract.** An
  ordinary token used to have none, and the wire filled the gap with an id that
  named nothing — indistinguishable, further down, from a real one. Existing
  tokens are brought into line at startup. A token's limits and lifetime now
  belong to its contract rather than to the door it came through.
- **Reception access can be ended for one submitter** rather than for
  everybody, and a link can be set to expire when the thing it refers to is
  resolved, or on a date the visitor themselves supplied.

### Fixed

- **A scheduled dispatch said `When: 1583139600000`.** It now says a time.
- **A widened notification rendered blank**, found by a real run rather than a
  test, and every fan-out failure now reaches the one place that notifies.
- **A pack whose release was denied at the scope an owner installs with** — it
  passed at the scope it was tested with.

## 26.8.14 — 2026-08-14

One capability leads this release: your server can serve a domain you already
own, with a certificate Recued issues and renews for you. Alongside it, Recued
now talks to considerably more of the MCP ecosystem than it did, and a tool
reached over MCP is governed in one place instead of two.

### Added

- **Bring your own domain.** Pro can issue and renew a certificate for a name
  you own — `recued.yourcompany.com` rather than a subdomain under
  `recued.net`. Settings → Server → Hostnames walks it: two DNS records,
  presented as one indivisible step, each with its own check. The second record
  is the one that does the work, and the panel says so, because "point my domain
  at Recued and I'm done" is half right — the first record makes the server
  *reachable* while issuance still fails, since the certificate authority
  validates a different name in a zone Recued cannot write. The cards show the
  relative name your DNS provider's form actually wants beside the full one,
  warn about Cloudflare's proxy default next to the record it breaks rather than
  after the check fails, and state that the trailing dot does not matter.
- **Renewal, and a watch on the record it all depends on.** Every custom domain
  renews, not only the address your clients happen to connect to. And because a
  domain whose delegation record was deleted keeps a valid certificate and keeps
  reporting "Verified" for about sixty days before everything fails at once, the
  delegation is now checked on its own and shown in the row beside the
  certificate status. The warning escalates a week out rather than two days out:
  repairing it means editing DNS and waiting for propagation.
- **Somewhere to upload your own certificate.** "Upload my own certificate" had
  been offered as a certificate source with nowhere in the app to upload one.

### Changed

- **Recued negotiates the newest MCP protocol, and its fallback covers the whole
  legacy era.** Recued speaks the current revision to servers that have it. The
  larger fix is underneath: three of the four legacy handshake revisions in
  common use were being refused outright, and the single-endpoint shape most
  deployed remote servers still speak had no path at all. If a remote MCP server
  would not connect, try it again.
- **A tool reached over MCP is governed in one place.** An enrolled MCP tool
  used to be reachable from chat by two routes with two separate gates, so one
  decision was enforced by whichever surface the model happened to pick. The
  per-tool classification you used to set in chat is gone: enrolling an MCP
  connection mints a pack for it on the spot — no second save — and the tool's
  risk tier comes from that pack's operation, resolved through the same rules the
  door reads. Classifications you had made by hand are migrated. The
  per-conversation scope picker retires with it; a peer's tools now arrive in
  the ordinary catalog already governed, so there is nothing to switch between.
- **Settings → Work Entities is gone.** Reads fan out across every source and
  writes are addressed by id, which left a default source and a per-source mute
  with nothing to decide. A Source is a pack, and is managed where packs are.
- **Approval asks are readable.** One live mail-send hold spent seven of its
  eleven lines printing `(null)`. Nothing was dropped — the reader still decides
  which fields matter — but absent, empty and identifier fields each fold onto a
  single labelled line that still names every member, and long ids render as a
  short correlatable prefix instead of in full. An approval surface you skim is
  an approval surface that approves everything.

### Fixed

- **A recipe can tell "it did not happen" from "it has not arrived."** A read
  against a collection now carries a verdict on how current its source is.
  Nothing failed while this was wrong, which is the point: the list call
  succeeds, the filter runs, the count is legitimately zero, and the run is
  legitimately green. The same verdict now rides the searches the AI itself uses
  — mail, calendar and files — which had been the ones dropping it, so a bare
  empty result was reading as a verified absence.
- **A run that refused every item now says so to the agent.** A loop continues
  on error, so a step that refused all ten of its items reported success with no
  errors. Both human surfaces already showed the tally; the agent's view did
  not. It also declines to suggest retrying a partly-refused run, which would
  have re-created the items that did land.
- **The "Renew now" button had no cooldown.** Repeat clicks issued repeat
  certificates against a certificate authority's weekly duplicate allowance,
  which once exhausted breaks automatic renewal too — near expiry, a
  self-inflicted outage.
- **An MCP protocol error no longer rides out on a 200.** A correct error body
  under a success status is read by nobody.
- **Operations belonging to an installed pack are governed at every door**, not
  only the one they were designed for. At the others they had been ungrantable
  rather than merely ungranted. Separately, the internal connection dispatch
  primitive can no longer be bound by an arbitrary recipe; it remains available
  as what it always was, host code.

## 26.8.13 — 2026-08-13

Two capabilities, both about a conversation that leaves your own machine. A
request sent to another person's server can now be answered by a *recipe* on
that server, and the answer resumes the run that was waiting for it. And chat
turns can carry files.

### Added

- **A recipe on the other server can answer.** The previous release let your
  server ask another one a question. This one lets the far side answer with a
  recipe rather than a person: the ask carries where the reply should land, the
  receiving server runs its own recipe under its own owner's rules, and the
  reply resumes the run that was held waiting for it. The authorization is bound
  to the evidence that justified it, so an answer cannot be replayed into a
  different request.
- **Files in chat.** The composer takes attachments, a file dropped in with no
  message behaves the way it does in a messenger, and a turn carrying files goes
  through the same approval gate as anything else that leaves your server —
  compose, approve, send.
- **A mail compose window**, reachable in the app at .
- **Commitment-reliability signals** — four derived facts about whether
  commitments in your world are being met, computed locally like the rest of the
  enrichment substrate.

### Fixed

- **A mail account enrolled after startup now works immediately.** It never
  joined the account registry until the next restart, so enrolling an account
  and sending straight away failed — with an error that pointed at the port
  rather than the cause.
- **Re-uploading a collection sheet no longer doubles the rent**, and a
  fundamentals refresh past 200 periods no longer duplicates history. Both were
  imports counting the same rows twice.
- **One chat notice never arrived.** A resolved data-diagnosis message was
  handled by the app but never subscribed to on the wire, so the branch that
  displayed it could not run.
- **Attachment filenames are escaped**, and an attachment marker now fires on
  the turn the file actually arrives on rather than the one after.

### Changed

- The app's shell cache was rolled twice so a change to how the app talks to
  your server could not linger in a stale browser.

## 26.8.8 — 2026-08-08

One capability dominates this release: a Recued server can now ask *another*
Recued server for something, and get an honest answer back. Alongside it, a
spreadsheet or bank statement can become records without a vendor connection,
and about eighteen new review packs ask a question of a service you already pay
for.

### Added

- **Server-to-server exchange.** Your server can send a request to another
  person's Recued server — a project update, a question, a record — and that
  server answers under its own owner's rules. The part that took the longest was
  not sending; it was making the *failure* useful. "Refused" and "unreachable"
  are now different things, a guard that declines says so rather than implying
  you should try again later, and a peer that cannot reply says that instead of
  going quiet. A request that is worth retrying is retried on a schedule; one
  that is not is not. A recipe can ask what became of a message it sent.
- **Import a file of records in one call.** A CSV — a bank statement, an export
  from another tool, a spreadsheet you keep by hand — becomes records through a
  single gated call, written in batches rather than one row at a time. A
  thousand-row import used to mean a thousand separate writes and a thousand
  audit rows against a quota that evicts the oldest; it is now around ten.
- **Statement import**, which turns a downloaded bank or card statement into
  records without connecting the bank at all. For accounts with no API, or that
  you would rather not connect, the file you can already download is enough.
- **Around eighteen new review packs**, each asking one question of a service
  you are already paying for: Stripe receivables, Zendesk ticket counts, GitHub
  scan coverage, Sentry measured-versus-extrapolated numbers, Twilio and
  PagerDuty reachability, Xero's first-page ceiling, Datadog cost windows,
  LaunchDarkly flag debt, Vercel edge-config exposure, Intercom content
  freshness, Brevo list reach, Close activity time, Asana allocation,
  Elasticsearch access blind spots, OpenAI standing credentials, and PandaDoc
  webhook delivery.
- **Federated projects**, for a project whose participants are on different
  servers.

### Changed

- **You can see what a pack would be allowed to do before you install it.** The
  permissions a pack asks for are shown up front, and where a connection needs
  scopes registered with the provider, the app names them *before* you
  authorize rather than after the authorization fails.

### Fixed

- **Browser Back returns to the list.** On the recipes and data screens the
  device's own Back gesture went somewhere unexpected; it now goes where you
  came from.
- **A connection's slug is shown only when it tells you something** — when two
  connections would otherwise read identically.
- **A failed boot can report itself.** The web app's own content-security policy
  was blocking the script that reports a failed start, so the one case where you
  most need a message produced none.

### Performance

Four places where a screen or a background task read an entire table to find a
handful of rows: cancelling a consumer's queued dispatches, the owner's
pending-approvals view, the blob collector's scan for the small share of rows
that actually carry a blob, and the pinned-row count behind the MCP surface —
the last around 390 times cheaper. None of these changed what you see; they
change how long you wait for it, and they matter most on the servers that have
been running longest.

## 26.8.5 — 2026-08-05

Two things dominate this release. The web app is now measured against a phone
rather than assumed to work on one, and a path that had never actually completed
— issuing a certificate for your own domain from the server — now does.

### Fixed

- **The app fits a phone.** Long values — a contract id, a pack slug, a failure
  message, a reference path — used to push a whole page sideways off screen, so
  the content you were reading moved out from under you. Every surface is now
  measured at 280px and 390px wide and holds its column. Where a strip or a wide
  table is *meant* to scroll sideways, it still does; that is now a deliberate,
  marked exception rather than an accident.
- **Keyboard position is held when a transient notice closes.** Dismissing a
  result banner used to drop focus to the top of the page, which for a keyboard
  or screen-reader user meant losing your place entirely.
- **Touch targets and labels** across Automation, Packs, Recipes, Contracts,
  Connections, Chat, Data, Logs, Reception and Settings — repeated controls now
  have distinguishable names rather than a dozen identical "Retry"s.
- **Certificate issuance for a custom domain could not succeed.** The request was
  capped at 30 seconds, and the signing request used a key type no public
  certificate authority will sign. Both are fixed, failover now decays through
  every configured authority instead of stopping at the first, and recovering an
  account no longer consumes a single-use credential.
- **A published domain name now appears within seconds** of the name being
  claimed, rather than on the next scheduled pass. A server that cannot yet
  provision states why instead of appearing idle.
- A setting stored outside its own table applied nothing and reported nothing —
  it looked saved and did not take effect.

### Changed

- **Your own data is budgeted for a server, not a browser extension.** The stores
  that cannot be re-fetched — your records, your shared data, your memory — were
  limited to 50–100 MB while replaceable copies of remote data were allowed
  gigabytes. That is inverted: the irreplaceable stores now hold up to 5 GB each.
- **Memory and the activity trail are separate.** What you write and keep is
  never pruned. The run-history trail is bounded and drops its oldest entries.
  Previously one name covered both, which made it unclear what could be
  discarded.
- **Chat costs less per turn.** A turn is dominated by the catalog of available
  tools rather than by the conversation; the default now sends a lean core and
  fetches detail on demand.

### Added

- Around twenty new packs, including Snowflake, Databricks, BigQuery, Hex,
  Atlassian Compass, Vanta, Teamwork, Netlify, DigitalOcean, Postmark,
  VirusTotal, Readwise, MusicBrainz, Wikidata, Open Library, Open Food Facts and
  several public-data sources.
- Storage read-out and a Reclaim action under Server ▸ Maintenance, with
  per-surface usage shown in the server popover.
- Request signing for connections, so vendors that authenticate by signing each
  request rather than sending a fixed key can be bound.

### Performance

- The hourly storage check no longer sums the whole activity log; the database
  maintains the total, so the check is constant-time regardless of history size.
- Retention no longer re-scans the entire log once per deleted row.
- Reading the tail of a long chat scaled with conversation length — roughly 400×
  slower at two thousand turns. It is now bounded.
- Cache expiry, prefix invalidation and eviction use indexed range scans instead
  of full passes.

## 26.8.4 — 2026-08-04

Almost all of this release is one thing: work you have started stays yours. The
webclient used to lose in-progress edits, keyboard position, and pending actions
whenever a route repainted, a background read landed, or the page reloaded. That
is now held across every surface.

### Fixed

- **Unsaved work survives navigation, reload, and background repaints.** Drafts,
  filters, selections, pagers, and in-flight actions are retained per surface
  rather than discarded when something else finishes loading. This covers Chat,
  Data, Records, Recipes, Kitchen, Contracts, Connections, Packs, Approvals,
  Reception, Automation, Logs, and Settings.
- **Keyboard focus is owned rather than lost.** After an action completes, focus
  advances to whatever now matters instead of falling back to the page. Where an
  action is refused, focus returns to the control that asked for it, so a
  keyboard user is not left without a position.
- **A leave with unsaved work is confirmed, not silently discarded** — including
  on reload and on switching servers.
- A revoked device now leaves the roster. The revoke was recorded and the refresh
  that should have followed was aborted by an unhandled error, so the device kept
  appearing as active.
- Connections: the Authorize button no longer fails silently, the readiness
  checklist lists only what the owner must actually enter, and the callback URL
  shown is the one this client uses.
- Packs: "Installed only" now filters, and Install is no longer inert on an
  uninstalled pack.

### Added

- **Keyless open-data packs — nothing to sign up for.** Weather Desk (current
  conditions, a seven-day and an hour-by-hour outlook, a schedulable morning
  brief, and a here-without-naming-a-place lookup), air quality with pollen, IP
  geolocation, public flight positions, and case-law retrieval. These need no API
  key and no account.
- 36 further vendor packs and 28 recipes.
- Every recipe now declares the packs it calls, so an install knows what it
  depends on rather than discovering it at run time.

### Changed

- Recipe ids end with the platform they bind to (`check-weather-open-meteo`
  rather than `check-weather`), matching the rest of the corpus. This affects the
  ten open-data recipes added since the last release; nothing previously
  published was renamed.

## 26.8.2 — 2026-08-02

The bulk of this release is a hardening pass over every surface that accepts
work from outside the server, and a matching pass over failures that used to
pass silently.

### Security

- **Every inbound work path now has an explicit ceiling.** The pair/RPC
  WebSocket enforces per-client and global in-flight limits plus a maximum
  payload size; the MCP HTTP transport, trigger dispatch, webhook dispatch and
  reception intake each bound their own concurrent work. Public doors enforce
  per-token concurrency tiers, anonymous recipe cost is capped, paired recipe
  pressure is bounded, and form limits are enforced per source. Previously a
  single client — buggy or hostile — could enqueue without limit.
- Door dispatch authority is resolved once and pinned, and every authority axis
  is diffed rather than spot-checked.
- OAuth provider runtime origins are pinned.
- Providers reject malformed pagination state instead of continuing from it.

### Added

- **Server receipts reach the webclient.** Server-side action outcomes are
  carried into Attention, unresolved receipts can be reviewed and reconciled,
  and diagnosis hands off to the server controls that can act on it — so a
  failure that happened while nobody was looking is visible and actionable
  rather than lost.
- Work-entity sources gain a read-through posture, qualified source id routing,
  and required landing adapters; first-party task sources move into packs, so a
  source is declared the same way whether it ships with the server or with a
  pack (D-192).
- MCP persists approval continuations, so an approval that outlives the
  connection can still be resumed.

### Fixed

- Failures that were previously swallowed now surface: vault resume, watch
  polling, scheduler background work, and file/MCP credential-refresh
  persistence all report rather than fail quietly.
- IMAP reconnects drain instead of accumulating; vault sync edges are
  serialized; every listener branch is closed on shutdown.
- A resumed audit entry keeps its original start time.
- The release manifest is published at every known channel path, not only the
  declared ones. An edge-channel server resolves to stable when no edge channel
  is declared, but still fetches `/edge/manifest.json` — so a stable-only
  release previously 404'd every edge server's update check.

## 26.8.1 — 2026-08-01

### Security

- **`nodemailer` is now `^9.0.3`.** The advisory affects the whole `8.x` line
  (`<=9.0.0`), so no patch release could clear it. The IMAP/SMTP send path
  submits with the exact option named in it — a message-level `raw` body, which
  bypassed `disableFileAccess` / `disableUrlAccess` and allowed arbitrary file
  read and full-response SSRF in the delivered message.
- `ws` is now `^8.21.1`, closing a memory-exhaustion denial of service reachable
  from the pairing and RPC transport, and `imapflow` moves to `1.6.5`. The
  dependency projection also picks up `libmime`, `mailsplit`, `iconv-lite`,
  `semver`, `socks`, and `ip-address`.

### Added

- **Pack-owned records (D-221).** Packs declare fixed relational storage with
  pack-wide version anchoring, and the reachable list operations hand back the
  ids they list, so a listed row can be acted on without a second lookup.
- **MCP as a declared surface (D-225).** Surfaces are declared rather than
  inferred, and their kernel packs are generated from that declaration.
- Recipe variables can be supplied as invocation arguments, with a rendered
  filter block for the caller (D-222); publishers may suggest connection values
  as hints without widening the schema a user controls (D-223).
- The webclient gains recovery flows for interrupted work — resuming paused and
  resolved recovery intents, reorienting stale ones, and recovering failed
  rechecks from Attention.
- `CLAUDE.md`, a short orientation file for AI coding assistants working in this
  repository. It links `ARCHITECTURE.md` and `CONTRIBUTING.md` rather than
  restating them.

### Changed

- **BREAKING — Tier-1 primitives are now gated by contract on the MCP wire and
  the chat channel (D-228.5).** Every tier-1 registry dispatch resolves through
  the operation admission gate. This is a second axis, not a replacement: a
  token's checklist says what that token may use, the contract says what the
  door may ever be granted, and both must pass — so a token can never widen past
  its contract. An owner with an unbound token and a wildcard door still admit.
  A one-time grandfather writes an explicit grant per previously-usable
  primitive, because the author default is fail-closed for scoped doors and
  customer instances and no such row could have existed before this release —
  without it, upgrading would have silently stripped operations like
  `mail.search` and `recipe.run` from every scoped contract.
- Recipe arguments now declare optionality honestly. 108 arguments across the
  corpus were presented to callers as optional when they were not.
- The release manifest is served per channel at
  `releases.recued.com/<channel>/manifest.json`. The bytes are identical at
  every path — one signature, one sequence, every channel inside each copy — so
  signature verification and the anti-replay floor are unchanged.
- The update check identifies itself as `recued/<version> (<platform>;
  <distribution-channel>)`. Every field is already computed for the check
  itself, nothing new is collected, and nothing in it is per-instance: two
  servers alike in those fields send byte-identical requests.

### Fixed

- The baked Docker image could not start — it rebuilt the wrong SQLite driver.
- A recipe-keyed watcher could not cross the pair RPC, and a webhook queue is
  now owned by the recipe draining it (D-228).
- The Learning panel crashed on a field that had stopped claiming a route
  (D-219).

## 26.7.26 — 2026-07-26

### Added

- Owner feedback on a chat execution can be retracted:
  `chat.execution.feedback.retract` withdraws one exact feedback fact and
  deterministically recompiles the affected span. As with the rest of the
  feedback surface, the caller names no case or feedback row.
- An `element.changed` shorthand for DOM watch triggers, alongside the existing
  trigger sugar.

### Changed

- `@recued/contracts` now declares `sideEffects`, so bundlers can tree-shake
  the modules that have none.
- Execution-case handling is tightened throughout: case grounding, experiment
  invariants, critic behaviour, retrieval, and the case vocabulary.

## 26.7.25 — 2026-07-25

### Added

- Encryption at rest for the server realm database, with production blobs keyed
  by default and a single database-open chokepoint.
- The Day-1 foundation packs and the recipes they reference now ship as JSON
  under `community/`, so the authoring guides have a local worked example.
- `ARCHITECTURE.md` and `CONTRIBUTING.md`.

### Changed

- Cloud document-provider files now have one credential authority: a connection
  owns enrollment, refresh, and revocation. The `collection.file.reauth` RPC is
  removed — re-consent goes through Data → Files → Add connection.
- The README points at <https://recued.com/docs> for installing, pairing, and
  authoring.

### Removed

- Internal benchmark tooling is no longer part of the published tree.

## 26.7.3 — 2026-07-20

### Added

- Initial AGPL-3.0-only public source export: the self-hosted server, the
  webclient, and the workspace packages they are built from.
- Reproducible public dependency projection and committed-source provenance
  metadata.
