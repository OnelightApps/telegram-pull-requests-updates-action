# Telegram Pull Request Updates
---
A simple Github action that sends a Telegram message when:
1. Pull request: opened, review requested, synchronize, closed
2. Pull request review: submitted, edited, dismissed
3. Pull request review comment: created, edited, deleted
---
## Usage
To use this action you need setup your workflow to trigger on pull request events.

#### Example 

```yml 
on:
  pull_request:
    types: [ opened, ready_for_review, review_requested, synchronize, closed ]
  pull_request_review:
    types: [ submitted, edited, dismissed ]
  pull_request_review_comment:
    types: [ created, edited, deleted ]
```
<br/>
You can include this action in your workflow as follow

```yml
- name: Pull Request Telegram Updates
  uses: OnelightApps/telegram-pull-requests-updates-action@1.7.0
  with: 
    bot_token: '${{ secrets.BotToken }}' # Your bot token from github secrets
    chat_id: '${{ secrets.CHATID }}' # Your chat id from github secrets
    topic_id: '${{ TOPIC_ID }}' # Your topic id
```


`Github Secrets:` To add your bot toekn and chat id as a github secret  you can refer to [Github docs](https://docs.github.com/en/actions/security-guides/encrypted-secrets#creating-encrypted-secrets-for-a-repository). <br>

`Bot Token:` To get a bot token you need to use [BotFather](https://t.me/botfather) on Telegram
or refer to [this](https://core.telegram.org/bots#3-how-do-i-create-a-bot) on how to create a bot.

`Chat ID:` You may use this [RawDataBot](https://t.me/RawDataBot) to get the chat id the for a group or a channel.

---

---

### Notes
When GitHub requests a review, the message names the person or team in that event.

Messages show the outcome first. PR numbers link to the PR, and GitHub usernames link to
their profiles. Display names come from the optional `user-names` input (`vars.CI_USER_NAMES`),
then from the webhook, with the login as a fallback. Review and comment messages link directly
to the discussion. Telegram link previews are disabled. A review is sent as one message with
a short excerpt of the review, up to five linked inline comments, and the comment count when
available. If the lookup fails after retries, the message reports that the inline comments are
unavailable and links to the review. Every inline comment also fires
`pull_request_review_comment` `created`. That event skips its own message
when the review covers it. A thread reply or a single comment is a
review with no text and one comment, and is sent as that comment. Reading the comments uses
`github_token` (default `github.token`, needs `pull-requests: read`). Without that access each
event is sent on its own. A Telegram 429 is retried after `retry_after` if the wait fits the job budget. Listen to both
`pull_request_review` and `pull_request_review_comment`: with only the latter, new comments are
skipped and never sent.
