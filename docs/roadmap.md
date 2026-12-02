# Roadmap

## Product thesis

wa_api exists so that an application can integrate against this simulator
first and, when it is time to move to Meta's real WhatsApp Cloud API, the
migration requires minimal changes.

The central thesis of the product is:

1. During the MVP and early stages, the client integrates against wa_api.
2. When it needs to move to the real Meta API, it should be enough to:
	 - replace the base URL with Meta's real URL;
	 - register the webhook in the Meta Dashboard.
3. The rest of the integration should keep working the same in essence:
	 auth, payloads, Meta-compatible routes, observable errors and webhooks.

If migrating to Meta requires rewriting application logic, the simulator has
not met its main goal.

## North Star

The project's north star is contract parity with Meta's WhatsApp Cloud API,
not internal implementation parity.

That means prioritizing:

- compatibility of public endpoints;
- compatibility of authentication and HTTP codes;
- compatibility of request and response payloads;
- compatibility of webhooks, signatures and observable semantics;
- compatibility of errors and relevant operational restrictions.

It explicitly does not mean copying every internal detail of Meta or turning
the product into a generic WhatsApp automation gateway.

## Product rule

Every roadmap decision must answer this question:

> Does this bring the simulator closer to, or further from, the scenario where
> an app can migrate to Meta by changing configuration rather than rewriting
> flows?

If a feature adds capability but breaks that discipline, it must not be a
priority.

## Priority areas

### 1. Harden Meta-compatible parity

Top priority for any gap that affects the simple-migration promise:

- routes and payload shapes;
- validations and error codes;
- inbound and outbound webhooks;
- media and templates;
- observable behavior of windows, statuses and delivery.

### 2. Reduce dependencies on the administrative plane

The dashboard, `/health` and `/api/session/*` must keep existing as the
simulator's operational plane, but they must not contaminate the contract
consumed by the client application.

The integrating app should depend on the Meta-compatible endpoints, not on the
simulator's internal APIs.

### 3. Measure compatibility with evidence

The roadmap should keep pushing for:

- executable specs;
- contract tests;
- a compatibility checklist;
- documentation of known gaps relative to Meta.

Compatibility should not be a marketing claim, but a verifiable goal.

### 4. Realistic operation for MVP environments

The simulator must be solid enough to run as the real backend of an MVP:

- repeatable deployment;
- session persistence;
- recovery from crashes;
- enough observability to diagnose deviations from Meta.

Operational robustness matters because a fragile simulator is not a useful
real stage before production.

## What counts as success

The roadmap is going in the right direction when:

- an app can develop and validate its full integration against wa_api;
- client code does not need special branches for a "simulator mode";
- the switch to the real Meta API is mostly limited to configuration;
- known deviations from Meta are documented and deliberate.

## What does not count as success

It would not be success to:

- force the client to rewrite flows when migrating to Meta;
- expose simulator features that do not exist in Meta as part of the main
	contract;
- depend on the dashboard or internal endpoints for cases that should be solved
	through the Meta-compatible API;
- grow features at the cost of losing contract fidelity.

## Next roadmap decisions

Each new block of work should fall into one of these categories:

1. close an observable difference from Meta;
2. reinforce a compatibility guarantee already promised;
3. improve operation and support of the simulator without touching the public
	 contract;
4. explicitly document a limit where parity does not yet exist.

That criterion keeps the project focused on its main promise: being an
integration stage before the real Meta API, not a parallel product with its
own contract.
