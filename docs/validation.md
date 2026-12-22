# Local acceptance evidence

The table is a sanitized numeric summary extracted from workstation acceptance reports. It preserves gate outcomes only; no raw logs, identities, database digests, machine paths or secrets are included.

| Gate | Date (UTC) | Result | Passed | Failed | Not run |
|---|---|---|---:|---:|---:|
| Integrated functional and security acceptance | 2026-12-22 | PASS | 66 | 0 | 0 |
| Bounded performance gate | 2026-12-21 | PERFORMANCE_PASS | 27 | 0 | 0 |
| Monitoring and protected metrics | 2026-12-21 | OBSERVABILITY_PASS | 28 | 0 | 0 |
| Container release and scan gate | 2026-12-21 | DEVOPS_PASS | 30 | 0 | 0 |
| Encrypted backup and recovery | 2026-12-21 | RECOVERY_PASS | 31 | 0 | 0 |

The first row is the integrated phase 04.07 result. Earlier specialized gates ran against their respective local checkpoints. The export does not rerun them or prove cloud availability, production throughput, browser accessibility or regulatory compliance.

The source manifest verifies the release checkpoint. A generated ignore policy and documentation are the only publication-specific additions; runtime source is unchanged.
