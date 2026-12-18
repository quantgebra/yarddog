# YardDog UI Design Rules

Binding UI and UX conventions for `yarddog-server/ui/` and `yarddog-server/src/http/pages/`. Follow these for all new
and updated pages.

## 1. Dedicated pages for actions with form inputs

Never embed multi-field create, import, edit, or launch forms inline on a list page or a read-only detail page. Every
action that collects user input goes on its own dedicated page:

- List and detail pages display clean action buttons in their page or section header linking to the dedicated page
  (for example, **New SSH key** -> `/admin/ssh/keys/new`, **Import SSH key** -> `/admin/ssh/keys/import`,
  **Add a config repository** -> `/config/new`, **Deploy** -> `/releases/:id/deploy`, **Make a release** ->
  `/releases/new`).
- Dedicated action pages use the standard `.form-page` layout:
  1. Breadcrumb back to the parent list or detail page.
  2. Header (`.form-page-head`) with a bottom divider and optional `.form-tabs` switcher when closely related modes
     exist (such as Generate vs. Import).
  3. Vertical `.form-stack` fields with `.form-hint` helper copy underneath inputs, hiding irrelevant sections
     progressively when a mode selector (such as `directory` vs. `git`, or auth type) changes.
  4. Bottom `.form-actions` row with one primary submit button and a **Cancel** link back to the parent page.
- Validation failures re-render the dedicated action page with the HTTP error status (`400`/`409`/`422`), preserving
  safe user inputs while never echoing secrets (passwords, tokens, private keys).
- Single-click, field-free row/header actions (such as `Delete`, `Remove`, `Read again`, `Try a login`) may remain
  compact inline button forms.

## 2. Scalable, filterable lists instead of tiles

Never lay out unbounded collections (targets, config repositories, releases, deployments, SSH keys, users) as card
tiles. Use either:

- A high-density, filterable `.table-wrap` table (with a `.filter-bar` wired via `data-filter-table` for search and
  attribute filters), or
- A GitHub-style stacked bordered list (such as `.ssh-key-list`) when each item carries rich multi-line metadata like
  fingerprints and public key disclosures.

Provide a dedicated detail drill-down page (e.g. `/targets/:id`, `/config/:id`, `/releases/:id`, `/projects/:id`) so
list rows stay compact and scannable at scale.

## 3. One domain concept per table

Never merge unrelated domain entities into one table with overloaded column headers. Each concept (such as Packages vs.
Processes on a Project page) gets its own dedicated panel and table with columns specific to that concept.

## 4. Domain-accurate progression and progressive enhancement

- Show pipeline progression directly where releases are listed: reached stages, active deployments, and next
  deployable stage(s) (handling both linear and branching DAG pipelines).
- Keep the **Safety Amber Industrial** palette (light and dark modes via CSS custom properties in `style.css`), tabular
  monospace for identifiers/versions/hashes/timestamps, zero external CDNs, and server-rendered Mustache templates that
  still function when JavaScript is disabled.
