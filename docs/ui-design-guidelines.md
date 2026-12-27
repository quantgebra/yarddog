# UI Design Guidelines

A working distillation of Apple’s Human Interface Guidelines, Google Material Design 3, Microsoft Fluent 2, and IBM Carbon. Use this document to guide YardDog’s interface design and as source material for the reusable `ui-design` skill.

This is a set of design principles, not a replacement for the official documentation or a component specification. Resolve detailed component, accessibility, and platform questions against the lead design system and the project’s actual frontend stack.

## 1. Start with a lead design system

Choose one design system to lead a product or feature. Borrow lessons from the others, but do not assemble an interface from visually incompatible components.

The lead system should fit:

- the product’s primary tasks;
- the density and complexity of its information;
- its target platforms and input methods;
- the existing visual identity and application shell;
- the frontend technology already in use.

**YardDog’s lead is IBM Carbon.** YardDog is an operational tool with dense status, release, pipeline, and diagnostic information. Carbon provides the strongest model for structured enterprise data and task-focused workflows. Apple informs hierarchy and restraint, Material informs adaptive behavior, and Fluent informs spacing, component states, and interaction feedback.

Preserve YardDog’s existing shell and amber identity. Improve the content and workflows inside that shell rather than redesigning navigation for its own sake.

## 2. What each source contributes

| Source | Primary lessons to apply |
| --- | --- |
| Apple Human Interface Guidelines | Clear hierarchy, content-first layouts, deliberate whitespace, consistency, restrained decoration, progressive disclosure, and approachable interaction. |
| Google Material Design 3 | Responsive and adaptive layouts, semantic color roles, explicit component states, accessible interaction, and coherent behavior across screen sizes. |
| Microsoft Fluent 2 | Systematic spacing, predictable alignment, information organization, clear focus and interaction states, purposeful motion, and durable component behavior. |
| IBM Carbon | Dense operational data, enterprise workflows, data-table design, structured grids, progressive disclosure, readable diagnostics, and efficient repeated tasks. |

These are complementary lenses. The lead system still determines the final component behavior and visual language.

## 3. Design around user intent

Before laying out a screen, identify the questions its user needs to answer.

For an operational screen, common questions are:

- What needs my attention?
- What is running, healthy, failed, or waiting?
- What changed, when, and who initiated it?
- What can I do next?
- Where can I find evidence before taking action?

Make the primary question visually dominant. Secondary metadata should support the answer without competing with it. Actions should appear near the object they affect.

Do not organize a page around the shape of the underlying API or database. Organize it around the user’s task.

## 4. Establish a clear hierarchy

A screen should remain understandable when scanned for a few seconds.

Use this order by default:

1. **Identity:** where am I, and what object or workflow is this?
2. **Status:** what is happening, and does anything need attention?
3. **Primary content:** what am I here to inspect or operate?
4. **Primary action:** what is the most likely next step?
5. **Supporting detail:** metadata, history, diagnostics, and advanced controls.

Use size, weight, spacing, and placement to establish hierarchy before adding color. A page full of equally prominent panels, badges, buttons, and headings has no effective hierarchy.

Each page should normally have one visually primary action. Secondary and destructive actions must not compete with it.

## 5. Keep navigation and structure consistent

Consistency reduces the effort required to learn each new screen.

- Keep the application shell, navigation locations, and route behavior stable.
- Use the same page-title, breadcrumb, action, status, and content patterns across features.
- Give equivalent objects equivalent representations.
- Keep terminology consistent across navigation, headings, forms, messages, and documentation.
- Preserve familiar keyboard and pointer behavior.
- Introduce a new pattern only when an existing one cannot represent the task well.

A consistent shell can contain different content layouts. Consistency does not require every screen to use the same card grid or table.

## 6. Use spacing and alignment as structural tools

Whitespace is part of the layout, not leftover space.

- Use a small, repeatable spacing scale; a 4 px base works well across the source systems.
- Group related controls with smaller gaps and separate distinct regions with larger gaps.
- Align headings, values, controls, and content edges to shared vertical key lines.
- Prefer a few intentional content widths over many arbitrary widths.
- Keep dense operational layouts compact without making targets or text difficult to use.
- Avoid adding borders and containers when spacing already communicates grouping.

A useful spacing progression is `4, 8, 12, 16, 24, 32, 48, 64`. Not every value needs to appear on every screen. Use the existing design tokens when implementation tokens are available.

## 7. Make typography carry meaning

Typography should expose structure and make values easy to compare.

- Use a restrained type scale with distinct roles for page titles, section headings, body text, labels, and metadata.
- Use weight and size before introducing additional typefaces or decorative styles.
- Keep body copy and operational values at readable sizes.
- Use tabular numerals for changing counts, durations, versions, and other compared numeric values.
- Give identifiers and technical values appropriate monospace treatment, but do not set entire screens in monospace.
- Allow long names to wrap or truncate predictably, with an accessible way to recover the full value.
- Avoid long runs of uppercase text and excessive letter spacing.

## 8. Treat color as a semantic role

Color should reinforce information that the layout and text already communicate.

- Define roles such as surface, text, muted text, border, accent, success, warning, danger, and information.
- Use the brand accent deliberately for identity, selection, and primary action.
- Reserve status colors for status and feedback.
- Never rely on color alone; pair it with text, an icon, a shape, or a position.
- Check text, controls, focus indicators, and status treatments for contrast in every supported theme.
- Avoid giving every panel or badge a different saturated color.

YardDog’s amber remains the brand accent. It should not become the default treatment for every actionable or emphasized element.

## 9. Design dense data for scanning

Dense interfaces become friendly through predictable geometry and sensible prioritization, not by removing necessary information.

### Shared columns

Rows that represent the same kind of object must share column tracks. Content length, badges, or action labels in one row must not move another row’s columns.

- Put stable identity, status, timing, and action data in predictable positions.
- Right-align numeric values when that aids comparison.
- Keep primary actions in a consistent action column or region.
- Let long labels wrap within their allocated track instead of resizing the whole layout.
- Use a shared parent grid, table layout, or subgrid rather than independent row-specific grids.

### Tables versus custom rows

Use a table when the main task is comparing values across many rows. Use a structured row or list when each item contains a small workflow, nested stages, or richer actions. In either case, maintain shared alignment.

Do not lay out unbounded collections as card tiles. Use a dense, filterable table for comparable records or a stacked list when each item carries rich multi-line metadata. Give records dedicated detail pages so collection rows remain compact, and add server-side search, filtering, and pagination when collections can grow beyond a comfortably scanned page.

Keep one domain concept per table. Do not merge unrelated entities under overloaded column headers; give each concept its own section and columns that accurately describe it.

### Progressive disclosure

Show the information needed for a decision first. Reveal implementation detail when it becomes relevant.

- Default to environment, release, status, timing, and next action.
- Put advanced metadata, raw values, execution details, and diagnostics behind clear disclosure controls.
- Keep failures and required decisions visible; do not hide essential state merely to make a screen look quieter.
- Preserve the user’s place when expanding or drilling into detail.

### Responsive behavior

At narrower widths, change the layout deliberately:

- preserve identity, status, and primary action first;
- move secondary metadata into wrapped rows or disclosures;
- stack tracks at a defined breakpoint instead of allowing uncontrolled compression;
- avoid horizontal scrolling for ordinary page content;
- retain the full value and all actions on small screens.

## 10. Design every component state

A component is not finished when its default appearance is done.

Account for:

- hover, active, focus-visible, selected, and disabled states;
- loading, refreshing, empty, partial, error, and success states;
- read-only and insufficient-permission states where relevant;
- long content, missing content, and maximum expected content;
- offline, stale, or interrupted operations where relevant.

Disabled controls should remain understandable. If the reason is not obvious, provide nearby explanatory text. Loading indicators should not cause the page to jump or erase useful existing content.

## 11. Make forms and workflows forgiving

- Use visible, persistent labels rather than placeholder-only labels.
- Explain required formats and constraints before submission.
- Validate near the field and explain how to fix the problem.
- Preserve entered values after an error.
- Group advanced options separately from the common path.
- Show the consequence and target of consequential actions.
- Use confirmation when an action is difficult to reverse, and make the confirmation specific rather than generic.
- Provide clear progress and completion feedback for long-running work.

Do not make users memorize identifiers or copy information between screens when the workflow can carry it forward.

### Inventory and action workflows

Use a consistent inventory-to-action workflow across YardDog and related products:

- Give every creatable inventory one clearly labeled primary action, such as “Create API key,” in the page header. Offer the same action in the empty state.
- Use a dedicated page for multi-field create, import, edit, and launch workflows. New entities use dedicated creation pages by default, including initially small forms, leaving room for validation, guidance, advanced options, previews, security notices, and future fields without changing the interaction later.
- Put list and detail page actions in the page or relevant section header, linking to the dedicated action page. Single-click, field-free row or header actions such as Delete, Remove, and Try again may remain compact inline button forms.
- Reserve dialogs for lightweight actions such as renaming, simple confirmation, or adding an existing object to a relationship. A dialog is appropriate only when the task has very few simple fields, no significant security or permission implications, and a real need to keep the inventory visible.
- Keep substantial action forms out of table rows, read-only detail pages, and modals.
- Structure a dedicated action page as a breadcrumb back to its parent, a clear heading, a vertical form with persistent labels and helper text, and a bottom action row with one primary submit action and Cancel. Reveal only fields relevant to the selected mode, and use tabs only for closely related modes such as Generate and Import.
- Return Cancel to the originating inventory or detail page, preserving its filters and page where practical.
- After successful creation, show clear confirmation and an obvious path to the created object. Present one-time credentials and required next steps without making the user search the inventory.
- Keep validation failures on the action page, return an appropriate HTTP error status such as `400`, `409`, or `422`, preserve safe entered values, and explain corrections beside the relevant fields. Never echo passwords, tokens, private keys, or other secrets back into the page.

Dedicated action pages trade an extra navigation step for a focused, accessible workflow that adapts to narrow screens and consequential configuration. Inventory and detail pages remain places to inspect and manage existing objects; action pages are places to complete a focused input task.

## 12. Make feedback purposeful and timely

Every action should produce an understandable result.

- Acknowledge input immediately when work begins.
- Show progress for operations whose duration is noticeable.
- Report what completed, what failed, and what the user can do next.
- Keep operational evidence available: timestamps, actor, target, logs, and error detail as applicable.
- Use motion to explain changes in state or spatial relationships, not as decoration.
- Respect reduced-motion preferences and keep essential information available without animation.

A success notification does not replace updating the underlying view. An error notification should not be the only place important diagnostic information can be found.

## 13. Write for humans

Use concise language that names the object, state, and next action.

- Prefer “Deployment failed” over “An error occurred.”
- Prefer “Retry deployment” over “Submit.”
- Use sentence case for headings, labels, and buttons.
- Explain technical detail when it helps the user act; move raw detail into diagnostics.
- Keep empty states useful: explain why the area is empty and offer the next valid action.
- Avoid internal jargon when an established user-facing term exists.

Consistency matters more than cleverness. The same operation should have the same name everywhere.

## 14. Build accessibility into the layout

Accessibility is a structural requirement, not a final visual audit.

- Make all workflows usable by keyboard.
- Provide a persistent, clearly visible focus indicator.
- Preserve meaningful reading and focus order when layouts respond or reorder visually.
- Use semantic headings, landmarks, tables, buttons, links, and form controls.
- Give icon-only controls accessible names.
- Ensure targets are large enough and separated sufficiently for touch and imprecise pointer input.
- Support text zoom and longer translations without clipping or overlap.
- Respect contrast, reduced-motion, and assistive-technology needs.
- Test actual interaction, not just static markup or automated audits.

## 15. Apply operational restraint to YardDog

YardDog should feel calm without concealing operational reality.

- Preserve the current shell and amber identity.
- Use Carbon-led structured layouts for release, deployment, pipeline, credential, and configuration screens.
- Give the release board stable shared columns across single-stage and multi-stage projects.
- Summarize first; expose pipeline internals, raw configuration, and diagnostics progressively.
- Keep deployment failures, required approvals, and running states prominent.
- Make logs and diagnostic evidence easy to reach from the affected step.
- Design for repeated expert use while keeping occasional use understandable.
- Validate layouts with realistic long names, multiple stages, mixed statuses, missing data, and narrow screens.

### YardDog implementation conventions

These conventions bind changes under `yarddog-server/ui/` and `yarddog-server/src/http/pages/`:

- Build dedicated action pages with `.form-page`, `.form-page-head`, `.form-stack`, `.form-hint`, and `.form-actions`. Use `.form-tabs` only for closely related modes, and place Cancel in the bottom action row.
- Use `.table-wrap` for dense inventories and `.filter-bar` with `data-filter-table` for client-side filtering of bounded collections. Use a stacked list such as `.ssh-key-list` when rich multi-line metadata makes a table unsuitable. Move filtering and pagination server-side when collections can grow substantially.
- Show pipeline progression where releases are listed: reached stages, active deployments, and next deployable stages. Handle both linear and branching directed acyclic graph pipelines accurately.
- Preserve the Safety Amber Industrial palette in light and dark modes through CSS custom properties in `style.css`. Use tabular monospace for identifiers, versions, hashes, and timestamps where it improves comparison.
- Keep external CDNs out of the product. Server-rendered Mustache templates must provide working navigation, forms, and essential workflows with JavaScript disabled; JavaScript enhances filtering, previews, disclosures, and live updates.

The clickable design exploration lives at `docs/ui-mockups/carbon-operations-redesign.html`.

## 16. Design workflow

Use this sequence for a new screen or redesign:

1. Identify the users, tasks, operational questions, and frequency of use.
2. Inventory real content, including long, empty, loading, error, and permission-limited cases.
3. Choose the lead design system and record why it fits.
4. Establish information hierarchy before styling components.
5. Define shared layout tracks, spacing, typography, and responsive behavior.
6. Design the complete state model and keyboard interaction.
7. Test with realistic data at desktop and mobile widths.
8. Review the result against the checklist below.
9. Reuse the resulting pattern in equivalent screens rather than creating a local variation.

## 17. Review checklist

### Hierarchy and task fit

- [ ] The primary user question and next action are obvious.
- [ ] One primary action has visual priority.
- [ ] Secondary metadata supports rather than competes with the main content.
- [ ] The page reflects user tasks rather than backend data structure.

### Layout and visual language

- [ ] Repeated rows share stable alignment and column tracks.
- [ ] Spacing communicates grouping and separation.
- [ ] Typography distinguishes content roles without unnecessary variation.
- [ ] Color has a semantic purpose and status is never conveyed by color alone.
- [ ] The existing shell and identity remain coherent.

### Content and states

- [ ] Long, empty, loading, error, success, and partial states are designed.
- [ ] Essential failures and decisions remain visible.
- [ ] Advanced and raw detail is progressively disclosed.
- [ ] Labels and messages explain the object, state, and next action.

### Interaction and responsiveness

- [ ] Keyboard order and focus treatment are clear.
- [ ] Every control has the required interaction states.
- [ ] Small screens preserve priorities without uncontrolled overflow.
- [ ] Long-running and consequential actions provide clear feedback.
- [ ] Reduced-motion and assistive-technology behavior is supported.

### Verification

- [ ] The design was checked with realistic data, not only ideal sample content.
- [ ] Equivalent objects behave consistently across screens.
- [ ] The implementation was exercised at representative desktop and mobile sizes.
- [ ] Detailed component decisions were checked against the lead system’s current documentation.

## 18. Reusable design skill

The user-scope `ui-design` skill makes this guidance available across projects. It first reads the project’s own rules, product context, and existing interface conventions, then applies the relevant parts of this guide. YardDog-specific implementation rules remain local to YardDog and serve as examples elsewhere rather than being imposed on other products.

The skill accepts:

- product positioning and target users;
- primary workflows and information density;
- target devices and frontend stack;
- existing shell, brand, tokens, and components;
- representative screens, screenshots, or markup;
- realistic content and edge cases.

It should produce:

- a lead-system recommendation with a short rationale;
- an information hierarchy and task-flow proposal;
- clickable mockups when requested;
- explicit responsive and component-state behavior;
- an implementation-ready alignment and spacing plan;
- an accessibility and design-review checklist;
- references to the official guidance used.

It should prefer improving an established product’s existing patterns over replacing its visual identity without a product reason.

## Official references

- [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)
- [Google Material Design 3](https://m3.material.io/)
- [Microsoft Fluent 2](https://fluent2.microsoft.design/)
- [IBM Carbon Design System](https://carbondesignsystem.com/)
