# Requirements question bank

Used by `/marvin:plan-create` in Step 3. It lists categories of questions, not a script to read
out.

## Rules

1. **Do not ask what you can find out.** Check the source and the scout report first. When they
   answer a question, put the answer in the "confirm my understanding" batch as a statement to
   confirm, not as a question.
2. **Offer options.** Every question comes with two to four concrete answers. Put the
   recommended default first and say briefly why. The user can always give their own answer.
3. **At most four questions per round,** the most consequential first: the ones whose answers
   change the design.
4. **Say why when it is not obvious,** in one short line: what the answer changes.
5. **Summarise after each round** in two or three lines, so a misunderstanding surfaces early.
6. **Stop when** every category is answered, recorded as an assumption, or explicitly out of
   scope, and every functional requirement has at least one acceptance criterion.
7. **An unanswered question becomes an `unconfirmed` assumption** with the default you
   proposed. It is never dropped silently.

## Depth by size

| Size | What it is | Categories |
|---|---|---|
| M | A feature across several modules, three or more pull requests | all; 8–10 briefly |
| L | A new subsystem, a data model change or an architectural decision | all, in depth |

A request smaller than M does not need a plan: route it to `/marvin:task-start`.

## Categories

### 1. Problem and outcome

- What problem does this solve, and for whom?
- How will we know it worked? An observable result or a metric.
- Why now? A deadline or a triggering event?

### 2. Actors and permissions

- Who uses this? Which roles?
- Who must not be able to see or change it?
- Tenant, organisation or owner scoping.

### 3. Core scenarios

- The main path step by step, from the user's point of view.
- Entry points: UI, API, background job, webhook, import, CLI.
- How often, and by how many users?

### 4. Data

- Which entities are created or changed? Required fields, validation, uniqueness.
- Lifecycle: edit, delete, archive, restore, retention.
- Existing data: does it need migrating or backfilling?

### 5. States and business rules

- Statuses and allowed transitions. Who can trigger each one?
- Calculations, limits, quotas, rounding, time zones.

### 6. Edge cases and errors

- Empty state, first use, duplicates, very large inputs.
- Two people or two processes acting on the same thing at once.
- What the user sees when something fails. Can they undo or retry?

### 7. Integrations

- External systems involved. Which is the source of truth?
- Sync direction and timing. What happens when the external system is down?

### 8. Interface

- Where does it live? Is there an existing pattern or component to follow?
- Loading, empty and error states. Accessibility. Languages.

### 9. Non-functional

- Expected volume and response time.
- Personal or sensitive data, audit trail, logging.
- Cost: paid API calls, model tokens, storage.

### 10. Constraints

- Deadline, compatibility with existing clients and data, budget, technology that must or must
  not be used.

### 11. Scope and delivery

- What is explicitly out of scope? What is the first usable increment, and what comes later?
- Behind a feature flag? For which users first?

### 12. Acceptance

- How will you check the whole feature is done? A demo scenario?
- Who signs off?

### From lessons

For each lesson the `lessons` search returned whose trigger matches this feature, ask the
question its action calls for, or add the check it requires.
