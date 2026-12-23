---
name: user-error-messages
description: Writing the error texts users see — precise cause with the real values involved, neutral tone, a next step that can actually help, a distinct error code and translation key for every cause, safe technical details, equivalent content in every language, and the trace id shown with the message in projects that support trace ids. Use whenever an error, warning or failure text in a UI is added, changed or reviewed, and whenever a backend error code that reaches the UI is added or changed.
---

# User-facing error messages

Covers what an error text says and which data it needs, wherever a user meets it: inline at a field,
in a notification or dialog, or as the failed state of a view. Related rules live elsewhere:

- Error envelope and status codes: `rest-api-design` skill.
- Creating and propagating trace ids, and what gets logged: `logging` skill.
- Where translations are kept: the project's frontend skill (e.g. `frontend-angular`).

## 1. What a message contains

In this order, as short as the facts allow:

1. **The event**: what was rejected, missing, expired or too slow, and why.
2. **The next step**: what the user can do about it.
3. **The trace id**, when the project supports them (section 6).

| Instead of                         | Write                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------ |
| "Upload failed."                   | "{file} is {size}. Uploads are limited to {limit}. Choose a smaller file."                  |
| "Could not connect to the server." | "{host} did not answer within {seconds} seconds. Try again in a few minutes."               |
| "Something went wrong with login." | "{host} rejected the password for {account}. Enter the current password in the settings."   |

## 2. Be specific

- Report everything the code knows about the cause. If a check ran and its result was negative, say
  so; do not make it sound as if the check never happened.
- Pick the verb that describes the event (expired, rejected, not found, timed out). "Failed" and
  "could not" are for causes that are really unknown.
- Identify the file, account, server, permission or limit concerned by its actual value.
- Keep one general text for codes the frontend does not recognise. When a user gets to see it, a
  mapping is missing: add it.

## 3. Stay neutral

- Describe events, not guilt: neither the user, nor another system, nor the app itself is accused.
- Naming who did what is fine when it is a fact ("The mail server refused the login").
- Leave out apologies, jokes, exclamations and comforting phrases.

## 4. Offer a step that works

- Suggest one action, the one most likely to solve the problem.
- Recommend a retry only for conditions that can pass by themselves, such as a timeout, a rate limit
  or a service that is down. Missing permissions and invalid input stay the same on a retry.
- Refer the user to support or an administrator only if the user cannot solve it alone, and make
  sure the message holds what that person will ask for.

## 5. Codes, parameters and translations

- Causes that need a different text or a different next step get different error codes, even if they
  share an HTTP status. Every code has its own translation key.
- The UI chooses the text by `error.code`. It neither displays nor parses `error.message`.
- Variable facts travel in `error.details`, typed per code in the shared contract, and fill
  placeholders in the translation. Format numbers, sizes and dates for the user's locale.
- If a value can be absent, provide a text that reads properly without it. Never render an empty
  placeholder.
- Credentials, tokens, stack traces, SQL, internal paths and raw exception texts never reach the
  user. They belong in the log, subject to its redaction rules.
- Every supported language states the same event, values and next step, in the form of address the
  project uses. Product names and technical identifiers are not translated.
- A test per code feeds the UI a complete error envelope and checks the resulting text.

## 6. Trace id

**Mandatory in every project that supports trace ids.** The trace id connects what the user sees to
the log lines of exactly that request, so a report containing it can be investigated directly.

- Every message about a failed request or background job displays its trace id. This includes the
  general fallback text and applies to every place a message can appear.
- Show the full id on a separate, labelled line after the message ("Trace ID: {traceId}"), with the
  label translated. The user can select it; offer a copy button where the layout allows.
- Use the id of the operation that failed: from the error envelope or the response's trace header,
  and for a background job from its failure record. Never substitute a newly generated id or that
  of another request.
- Read the id in one shared helper and render it in one shared place, so no message can forget it.
- Leave the line out only if no id is available, for example for validation that runs purely in the
  browser. Do not show an empty label or a placeholder value.
- If a failed backend request arrives without an id although the project supports them, fix the
  backend or proxy that drops it.
- Test both cases: the id is displayed when the error carries one, and the line is absent otherwise.

## Review questions

- Would the user know what happened and to which file, account or server?
- Is the next step possible for this user, and can it succeed?
- Is the wording free of accusations, apologies and filler?
- Does each cause have its own code, key and test, and do all languages match?
- Is everything confidential kept out?
- Is the trace id displayed, if the project supports trace ids?
