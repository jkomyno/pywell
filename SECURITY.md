# Security policy

## Reporting a vulnerability

Please report suspected vulnerabilities privately to the maintainer email in [the package manifest](./packages/pywell/package.json). Include the affected version or commit, the browser, a minimal reproduction and the impact. Remove secrets and personal data before sharing a report.

## Scope

Pywell runs Python in a dedicated browser worker. Terminating a worker stops the interpreter. Code in that worker can still use JavaScript, make network requests and access storage available to its origin. See [the trust boundary](./COMPATIBILITY.md#trust-boundary) before accepting input from other people.

Examples of useful reports include a failure to terminate a timed-out worker or a way to bypass package digest checks.
