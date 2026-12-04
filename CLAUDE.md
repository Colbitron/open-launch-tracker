# Open Launch Tracker

A free, open-source site showing where launch vehicles and spacecraft are, live and in replay.

- **Vocabulary:** use the terms in [GLOSSARY.md](GLOSSARY.md) exactly, in code, copy and conversation.
- **Spec:** when a task needs product scope or a design decision, open [docs/spec/README.md](docs/spec/README.md) and read only the files it points you to for that task.
- **Reasons:** when a choice looks surprising, check [docs/adr](docs/adr) before changing it.
- **Checks:** run `pnpm check` from the root; it must pass before a change is done.

## Standing rules

- Stay on free tiers. Anything that would cost money goes to the maintainer for approval before it is built.
- Run `pnpm check` locally before every push. GitHub Actions also runs it on every pull request and push to main.
- Keep tests few and purposeful; mark steering tests temporary and remove them at milestones.
- Production deploys happen only when the maintainer says so.
- Webcast video is never read automatically.
