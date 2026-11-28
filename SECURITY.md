# Security

## Reporting a vulnerability

Please report a vulnerability privately, through GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. The report reaches the maintainer as a private security advisory.

Do not open a public issue or pull request for a vulnerability, and do not post its details anywhere public until it is fixed.

## In scope

- The site at [www.openlaunchtracker.org](https://www.openlaunchtracker.org) and its staging copy: static files served by Cloudflare.
- The published-files pipeline: the files the Convex backend writes to Cloudflare R2, served at `data.openlaunchtracker.org` and `staging-data.openlaunchtracker.org`, which the site reads.
- The Convex backend's scheduled jobs, which fetch from the sources, store what they read, publish files and send alert emails.

Everything runs on free tiers. Every Convex function is internal, as a lint rule enforces, so no function can be called from outside the deployment ([the Convex package's README](packages/convex/README.md), at its start); browsers never connect to Convex ([ADR 0001](docs/adr/0001-viewers-read-published-files-only.md)). A way to make a job publish wrong files, exhaust a free tier, or reach a function or a secret is in scope.

Out of scope: the third-party services themselves (Cloudflare, Convex, Resend and the data sources), and reports from automated scanners with no demonstrated effect.

## What to expect

This is a volunteer project. Reports are handled on a best-effort basis, with no fixed response time, and there is no bug bounty. A confirmed vulnerability is fixed in the repository, and the report is credited in its advisory unless you ask otherwise.
