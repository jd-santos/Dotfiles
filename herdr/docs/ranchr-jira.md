# Ranchr Jira board

[Ranchr](../.config/herdr-app/mods/ranchr/README.md) can show Jira Cloud issues in the Board. The `ranchr-jira` helper calls Jira's REST API as you, so you can move issues, post comments, and edit titles and descriptions without leaving Herdr.

## Connect Jira Cloud

1. Install Python 3.9 or later and stow the `bin` package.
2. Add this entry to `boards` in `~/.config/herdr-app/ranchr.local.json`. Keep your real site and account in this local file, not in Git.

```json
{
  "boards": [{
    "id": "jira", "label": "Jira", "run": ["~/bin/ranchr-jira"], "timeout": 60,
    "jira": {
      "site": "example.atlassian.net",
      "email": "you@example.com",
      "token": "keychain:jira-api-token",
      "project": "PROJ"
    }
  }]
}
```

Set `token` to a reference to your [Jira API token](https://id.atlassian.com/manage-profile/security/api-tokens), not its value:

- `"env:JIRA_API_TOKEN"`: an environment variable Herdr App can see.
- `"keychain:SERVICE"`: a macOS keychain item. Add one with
  `security add-generic-password -s jira-api-token -a "$USER" -w`. Use
  `"keychain:SERVICE/ACCOUNT"` to pick the account.
- `"op://vault/item/field"`: a 1Password reference, read with `op read`.

Open **Board** in Ranchr and select **Jira**. By default it shows **To Do**, **In Progress**, and **Done**, with **Mine** and **Team** views.

## Customize the board

| `jira` field | Meaning |
| --- | --- |
| `project` / `jql` | The issues: a project key, or any JQL (without `ORDER BY`). |
| `excludeTypes` | Issue types to leave off, such as `["Epic"]`. |
| `lanes` | Lanes in board order, each `{ "id", "label", "status" or "statuses", "tone" }`, or `"category"` in place of statuses. `"final": true` lets only the issue's assignee move it there. `"max": 50` gives a long lane its own query and keeps the 50 most recently updated. |
| `views` | `[{ "id", "label", "jql" }]`, where `jql` narrows the view. The default is Mine (`assignee = currentUser()`) and Team. |
| `order` | The board's `ORDER BY` (default `Rank ASC`). |
| `doneDays` | How long Done issues stay on the board (default 14). |
| `priorityTones` | Priority name to card tone, such as `{ "Highest": "blocked" }`. |
| `quietPriority` | A priority not worth naming on cards (default `Medium`). |
| `estimateField` | A custom field to show as Estimate, such as `customfield_10016`. |
| `title` | The board's name in the header. |

## Editing issues

**Move** offers only the statuses Jira's workflow allows from where the issue is.
Comments and descriptions are markdown, converted to and from Jira's document
format. Mentions, panels, images, checklists and some other formatting can't be
written back, so the drawer warns before a description save that would flatten
them.

## Test the converters

`ranchr-jira md-to-adf` and `ranchr-jira adf-to-md` run the converters on
standard input, with no network. `bin/tests/ranchr-jira.test.sh` tests them.
