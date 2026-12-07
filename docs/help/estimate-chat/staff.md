---
feature: estimate-chat
role: staff
title: A customer's chat message reaches you in the corner of every staff page — and by email and text
summary: A message sent from the chat on a customer's estimate, or texted back by the customer, becomes a Waiting row in the chat dock on every staff page, emails and texts the staff routed for "Customer chat message", or the office address when nobody is; reply from the dock, the builder's Messages or by answering the alert email, and the customer is texted and emailed the reply.
---

## What this is for
Customers write on the chat on their estimate (Ask a question, Chat with us in the bottom bar, Message us, or the link in a reply text). Every message lands in the one estimate thread, and this page is how it reaches a person and how the person answers.

## Before you start
- **Who gets the alert:** Settings → Staff logins → each person's notifications → tick **Customer chat message** for email, text or both. With nobody ticked, the office address (Settings → Automations → the alert's "Send to") is emailed so a message is never silent.
- **The alert itself:** Settings → Automations → **Customer wrote on the estimate chat** — on/off, Text/Email/Both, and the wording (placeholders `{{customer}}`, `{{job}}`, `{{message}}`, `{{hours_tag}}`, `{{hours_line}}`, `{{link}}`). Out of hours the subject carries *(after hours)*.
- **Office hours** shown to the customer are Monday to Friday, 8am to 5pm Melbourne (since 12 Nov 2026). They are fixed in the code, not a setting, and they are the same hours every "business hours" and "working day" due time on the Work queue counts in.

## Steps
1. A customer sends a message. The dock in the bottom-left corner of every staff page pops open, chimes, and lists the estimate as **Estimate chat · Waiting** with the customer's name, the job address and their last line.
2. Press the row. You see the whole thread, **Call**, **Record** (their CRM record) and **Open estimate**.
3. Type in **Reply to the customer…** and press **Send**. The reply is posted on the thread and the customer is texted and emailed a link that reopens their chat (the *Reply on the estimate chat* automation, same as replying from the builder).
4. Or reply from the estimate itself: the builder's messages panel works exactly as before.
5. Or reply to the alert email from your mailbox. When the reply domain is set up (Settings → Company, the `reply+…` address on outgoing mail), an emailed reply from a staff address is posted on the chat as your reply and the customer is notified the same way. Only the text above the quoted email is posted.
6. **Replies by email and text join the chat (since 12 Nov 2026).** When a customer answers one of our emails about their estimate (any email with the `reply+…` address), or texts back within 30 days of a text we sent them about it, their words are posted on that estimate's chat as their message and show in the dock as Waiting. The email or text itself is still in the CRM's Messages, once, and an emailed reply is still copied to the office mailbox.
7. **Every text reply comes to the chat (since 1 Dec 2026).** A customer who texts back when we have not texted them about an estimate in the last 30 days is no longer left in the CRM alone: their text goes on the chat of their **newest estimate** (the customer is found by the mobile on their record), and failing that on the estimate of the last text we ever sent that number about one. It shows in the dock as Waiting, and the staff ticked for **Customer chat message** are alerted exactly as for a typed chat message. Reply from the dock and they are texted and emailed as usual. Only a text from a mobile with no estimate at all stays in Messages, and waits on Today in the CRM. STOP, START and HELP are handled as before and never reach the chat. Replying to the chat alert from your mailbox posts your reply on the chat (this had not worked before 12 Nov: the lookup behind it always failed).
8. **Help, visit and call requests pop up too (since 17 Nov 2026).** When Lead L9, L10 or L13 is switched on under Automations, a customer asking for help, a visit time or a call shows in the dock as **Estimate chat · Needs help: …**, **Visit request** or **Call request** on their estimate, with the chime. Press it to reply in that estimate's chat. The row goes once someone replies, logs a call, offers a time or books a visit, and after a day either way. A request with no estimate (the holding page's call back) comes by email or text only.
9. **A new online enquiry pops up too (since 8 Dec 2026).** The moment a customer gives their details in the online quote and sees their range, the dock chimes and shows **Estimate chat · New online enquiry — just got their range** with their name. Press it and type: your message appears on their screen within a few seconds, while they are still filling the quote in. The row goes once someone replies or logs a call, and after a day either way. It needs the "New online enquiry — details given" automation switched on.

## Talking to a customer while they are still in the online quote
From 6 Dec 2026 the estimate's chat reaches a customer who is still on the online quote, not only one who opens their link later.

1. **You are told the moment they have a range.** When a customer gives their name, mobile and email and is shown their range, everyone routed for **New online enquiry — details given** (Settings → Staff logins) gets an email and a text, at any hour. With nobody ticked for the email, the office address gets it. Nobody is texted unless their login has the Text box ticked and a mobile on it.
2. **Open the estimate from the alert and use its Chat tab** (or the chat pop-up). Type and send as usual.
3. **They see it on the page they are on.** Within a few seconds a **Chat** button at the bottom right of their range screen (and of the quote stage, while they work through the cards) shows a count and a preview of your line. They tap it, read, and answer in the same box. Your message is also emailed and texted to them, as before.
4. **Their answer comes back to you the usual way** — a Waiting row in the chat dock, and the email (and after-hours text) for "Customer chat message".

Two lines are written for you, and both show in the Chat tab marked **automatic**:
- **The welcome line.** The moment the range shows, one line goes on their chat in the estimator's name: "Hi Sam, you can get a more detailed range on your quote with just a few clicks — just press Get my quote range. Let me know if you need any help or have any questions." It names the button the customer can actually see. No email and no text is sent for it.
- **The offline line.** If they write while the office is closed (outside Monday to Friday, 8am to 5pm), they get "Thanks for your message. We are offline right now … we have it and will reply to you soon." You are still emailed (and texted, by your routing). It is written once per closed stretch, not after every message.

An automatic line never counts as a reply: the customer stays a Waiting row in the dock and stays on Today until a person answers. Both lines can be reworded or switched off under Settings → Automations ("Lead — welcome on the chat when the range shows", "Chat — we are offline").

## What the colours and labels mean
- **Waiting** (amber) — the customer's last line has no reply yet.
- **Live** — a person has replied since their last line.
- **Estimate chat ·** before the last line — this row is an estimate thread (the others are website assistant chats).

## If something goes wrong
- **No email or text arrived.** Check the person's ticks under Staff logins, and that the automation is on. Since 17 Nov 2026 the text only goes out of office hours (and on Settings holidays); in office hours it is the email and the pop-up. With nobody ticked, only the office address is emailed. Every send is on the customer's CRM record and in Messages.
- **A text reply landed on the wrong estimate.** With no recent text about an estimate to go by, it goes on the customer's newest estimate. The text is also in the CRM's Messages under the customer, so nothing is lost; answer it from the chat it landed on.
- **The row does not show.** The dock lists threads with a customer line in the last three days; older threads are on the estimate and in the CRM record.
- **An emailed reply did not reach the chat.** The reply domain must be configured (an outgoing alert without a `reply+…` Reply-To cannot be matched), and the reply must come from a staff login's email address. Post it from the dock instead.

## Related
- `docs/help/automations/staff.md` — switching and wording every automatic message.
- `docs/help/estimate-chat/customer.md` — what the customer sees.
