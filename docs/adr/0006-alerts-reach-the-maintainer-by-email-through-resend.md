---
status: accepted
---

# Alerts reach the maintainer by email through Resend

With nobody at a console, an alert is only useful if it reaches the maintainer, at three in the morning if need be, and stored alerts reach nobody. Alerts are sent by email, through Resend's HTTP API on its free plan: 100 emails a day and 3,000 a month, as read on 2026-11-14. Email arrives on a phone without another app, keeps a record that can be searched, and costs nothing at this volume. Urgent alerts (a stop, a stall) go within five minutes and the rest in an hourly digest, under a ceiling of 30 emails a day for each deployment, well inside the free allowance. Alerts are sent from an address on the project's domain, `openlaunchtracker.org`, which is verified with Resend, so they may go to any address.

## Considered Options

- **Checking by hand.** Rejected: a block or a stall during a launch would go unseen until someone looked.
- **A chat webhook (Discord, Slack).** Not chosen: it needs another app on the maintainer's phone and a channel kept private, and gives nothing email does not.
- **The Convex Resend component.** Not chosen: a dependency and a component with its own tables and queue, on top of which the digest, the ceiling and the reporting of a failed send would still have to be written. One request with `fetch` is enough.

## Consequences

- The API key is a secret in Convex's environment settings, entered by the maintainer, like the Space-Track login.
- If Resend refuses a send, delivery fails visibly (`emailFailure` on each alert) and alerts stay in the store.
- Revisit when: Resend's free plan shrinks below about 30 emails a day; the alerts regularly reach the daily ceiling; or alerts are wanted somewhere other than email.

## Configuration

Three settings in each Convex deployment's environment configure delivery: `RESEND_API_KEY`, a key with Sending access only; `ALERT_EMAIL_TO`, the recipient; and `ALERT_EMAIL_FROM`, the sender, such as `Open Launch Tracker <alerts@openlaunchtracker.org>` (a bare address is accepted too). Each alert's subject names the environment that sent it inside the bracket after the product's name, as in `[Open Launch Tracker staging]`, taken from the optional `ALERT_EMAIL_ENVIRONMENT`, or else from the cloud deployment's own name. The ceiling of 30 emails a day is counted per deployment, each in its own database, and the development and production deployments share one Resend free account: at their ceilings they send at most 60 a day, inside its 100.
