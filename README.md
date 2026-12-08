# n8n-nodes-fallthere

This is an n8n community node package for [Fallthere](https://fallthere.com), the shared workspace for teams of people and agents. It lets you create rows, tasks, calendar events, companies, documents and direct messages in Fallthere, and start a workflow when something happens in your workspace.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [Triggers](#triggers)
- [Example workflows](#example-workflows)
- [Things to know](#things-to-know)
- [Compatibility](#compatibility)
- [Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation.

In short, on a self-hosted n8n (as an owner or admin): go to **Settings > Community Nodes > Install**, enter `n8n-nodes-fallthere`, accept the risk notice and install. The nodes **Fallthere**, **Fallthere Trigger** and **Fallthere Message Trigger** then appear in the node panel.

## Credentials

The package has one credential, **Fallthere API**.

1. In Fallthere, open **Settings > Integrations > API keys** and create a key. Make it a key for **all teams** (webhooks need this) and, if you want to use the actions, one **with write access**. The key starts with `pfapi_` and is shown only once.
2. In n8n, create a **Fallthere API** credential and paste the key in **API Key**.
3. Leave **API URL** as `https://api.fallthere.com`, unless your organization has its own address.

Saving the credential runs a test request (`GET /v1/me`), so a wrong key is caught right away.

## Operations

The **Fallthere** node has these actions:

| Resource | Operation | What it does |
|---|---|---|
| Row | Create Row | Creates a row in a table, with its title and column values. |
| Task | Create Task | Creates a task, with a due date and assignees (names or email addresses of people in the team). |
| Calendar Event | Create Calendar Event | Creates an event in a calendar. |
| Contact (Company) | Create Contact (Company) | Creates a company in Companies; if the domain already exists, no duplicate is created. |
| Document | Create Document | Creates a document in a team, with Markdown text. |
| Direct Message | Send Direct Message | Sends a message in a direct conversation (up to 4000 characters). |

The lists of teams, tables (of the right kind: tasks, calendars) and conversations are loaded from your Fallthere account. Table columns are chosen with the column mapper under **Columns**, so only the columns you can write are offered.

## Triggers

**Fallthere Trigger** subscribes itself to Fallthere (`POST /v1/webhook`) when you activate the workflow and removes the subscription when you deactivate it. Events:

- **New Row**: a new row is added to a table
- **Task Completed**: a task is moved to a done status
- **New Form Response**: someone submits a form
- **New Calendar Event**: an event is added to a calendar
- **Deal Won**: a deal is moved to a won stage

You can limit a trigger to one table. Every delivery is verified (HMAC-SHA256 signature over the exact body, at most 5 minutes old), test deliveries and duplicates are dropped, and the output contains the event data, the delivery `id`, `elemento_id` (the id of the row or page) and `riga`, the row as it is now.

**Fallthere Message Trigger** (**New Direct Message**) checks your direct conversations each time n8n polls, and starts the workflow for each new message. It does not fire for your own messages unless you turn on **Include my messages**.

## Example workflows

**Mail to task.** *Email Trigger (IMAP)* > *Fallthere* (Resource: Task, Operation: Create Task; Title: the email subject; Due Date: `{{ $now.plus(2, 'days') }}`; Assigned To: `jane@example.com`). Each incoming support email becomes a task in your team's task table, due in two days.

**Deal won, tell the team.** *Fallthere Trigger* (Event: Deal Won) > *Slack* (send a message with `{{ $json.titolo }}`). When a deal reaches a won stage in Fallthere, the channel is told.

**Form to CRM.** *Fallthere Trigger* (Event: New Form Response) > *Fallthere* (Resource: Contact (Company), Operation: Create Contact (Company); Name: the company field of the response, Domain: the domain). Because an existing domain is never duplicated, the workflow is safe to run twice.

**Daily report to a document.** *Schedule Trigger* > *HTTP Request* (your data source) > *Fallthere* (Resource: Document, Operation: Create Document; Team: your team; Text: the report as Markdown).

## Things to know

- **Dates.** The Fallthere API accepts a day (`2026-12-20`, `20/12/2026`) and rejects values with a time. n8n gives dates with a time, so the node sends only the day.
- **Key scope.** A read-only key gives a clear error (403) on the actions. Webhooks need a key for all teams.
- **Errors.** API errors become node errors. Known error codes are shown with an English message; the original message from the API (which is in Italian) and the fields that were wrong are kept in the error details. With **Continue on fail**, an error is passed on as an item with an `errore` field.
- **Public address.** The trigger needs n8n to be reachable over https with a public name (Fallthere refuses private addresses). For local tests, use a tunnel and set `WEBHOOK_URL`.
- **Field names.** Names of fields in the data returned by the API (for example `titolo`, `riga`, `valori`) come from the Fallthere API and are in Italian.

## Compatibility

Built and tested with n8n 2.x (`n8nNodesApiVersion` 1) and Node.js 22 or later. The package has no runtime dependencies.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Fallthere](https://fallthere.com)
- License: [MIT](https://opensource.org/licenses/MIT)
