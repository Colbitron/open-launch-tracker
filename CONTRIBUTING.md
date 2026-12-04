# Contributing

Issues and pull requests are welcome. To report a vulnerability, use [SECURITY.md](SECURITY.md)'s private channel instead of an issue.

## Before you start

- **Setup:** [README.md](README.md), "Run the site", gets you from a clone to a running dev server. Each package's README says how that package is run, tested and built.
- **Words:** use the terms in [GLOSSARY.md](GLOSSARY.md) exactly, in code, copy and discussion. Each entry also lists the words to avoid.
- **Scope and design:** the spec starts at [docs/spec/README.md](docs/spec/README.md), which points you to the file for each part of the product.
- **Reasons:** when a choice looks surprising, check the decision records in [docs/adr](docs/adr) before changing it.
- **Adding a mission** is the likeliest outside contribution: [data/README.md](data/README.md), "Adding a mission", walks through it.

## Making a change

- Keep each pull request to one focused change.
- Be civil in issues and pull requests. The maintainer may lock or remove threads that aren't.
- Run `pnpm check` locally before every push; it takes about 10 minutes or more on an ordinary laptop. GitHub Actions also runs it on every pull request and push to main, and it must pass there before a change is merged. `pnpm format` fixes formatting.
- Keep tests few and purposeful: test what would be costly to get wrong, not every line.
- The project runs on free tiers. A change that would cost money to run needs the maintainer's approval before it is built.
- Webcast video is never read automatically.
- **Forks:** `packages/site/package.json`'s `build:staging` and `build:production` hold the project's PostHog key; replace or remove `POSTHOG_KEY` there before serving your own copy (the site's README, "Analytics").

## Licenses of contributions

By contributing you agree that your contribution is licensed under the project's licenses ([ADR 0003](docs/adr/0003-gpl-3-code-cc-by-data.md)): code under GPL-3.0-only ([LICENSE](LICENSE)), and data under CC BY 4.0 ([LICENSE-DATA](LICENSE-DATA)).

The project is developed with the help of AI coding assistants.
