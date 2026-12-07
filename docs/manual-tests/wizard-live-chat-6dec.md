# Manual test — wizard live chat, new-enquiry alert, no automatic online-estimate tick (6 Dec 2026)

Needs migration `20270328000000_wizard_live_chat_auto_lines.sql` applied first.

## Before you start
- Settings → Staff logins: on your own login, tick **Email** and **Text** for **New online enquiry — details given**, and make sure the login has your mobile.
- Have two browsers: one signed in as staff, one private window for the customer.

## 1 · Online estimate is not ticked by itself
1. Estimates list: no wizard estimate shows the violet **Online estimate** chip (unless you tick it).
2. Open any estimate → Job settings → tick **Online estimate (quote without a visit)**. The chip appears on the list. Untick it; it goes.

## 2 · New enquiry: email and text
1. In the private window, start an online quote on the website and go through to the price range, giving a name, your own mobile and an email.
2. Within a minute you get an email "New online enquiry — <name>, <street>" and a text with the same words and a link.
3. Go back and change an answer so the range re-prices. No second email or text arrives.

## 3 · The welcome line
1. Still on the customer's range screen: a **Chat** button at the bottom right shows **1** and a preview starting "Hi <first name>, you can get a more detailed range…". It names the same button the screen shows.
2. Tap it. The line is there in the estimator's name. Close it; the count is gone.
3. Staff side: open the estimate → Chat tab. The same line shows, marked **automatic**.
4. The customer is NOT a Waiting row in the chat pop-up because of this line alone.

## 4 · Talk to them live
1. Staff: in the estimate's Chat tab, type "Hi, are the ceilings in?" and send.
2. Customer (do not reload): within about ten seconds the Chat button shows **1** and the preview of your line. Tap, read, answer.
3. Staff: the answer appears in the Chat tab and as a Waiting row in the chat pop-up; the usual "Chat from…" email arrives.
4. Customer: press the main button to go to the quote stage. The Chat button is still there, with the whole conversation.

## 5 · Out of hours
1. After 5pm or at the weekend, as the customer, send a chat message.
2. A line appears in the chat: "Thanks for your message. We are offline right now…". Send a second message: no second offline line.
3. Staff: the "Chat from… (after hours)" email arrives (and the text, if your login is ticked for it). The customer is still a Waiting row — the automatic line did not count as a reply.

## 6 · Wording and switches
Settings → Automations: "New online enquiry — details given, range shown", "Lead — welcome on the chat when the range shows" and "Chat — we are offline" each have their wording and an on/off switch. Switch the welcome off, start a new online quote: no Chat button appears on the range until somebody writes.


## Added 8 Dec — the staff chat pop-up

1. Stay signed in as staff on any screen with the chat pop-up, sound on.
2. In a private window, fill in the online quote with a name, mobile and email until the range shows.
3. Within about 10 seconds the pop-up should chime and show **New online enquiry — just got their range** with that name.
4. Press the row, type a message and send. In the private window the Chat button should show it within a few seconds.
5. Answer from the private window; the pop-up chimes again with the reply.
