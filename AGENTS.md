# Development guidelines

- Read [ROADMAP.md](ROADMAP.md) before planning features. Update it after completing an approved milestone and distinguish shipped behavior from proposals.
- Preserve the Angular → Express → ESP32-C6 architecture and PostgreSQL persistence unless a change is explicitly approved. Prefer incremental changes, reuse existing modules, and avoid unnecessary dependencies.
- Research and discuss OTA alternatives before replacing the existing mechanism. Record major decisions, trade-offs, and hardware evidence in the roadmap.
- For API changes, check the Angular service, Express route, and device handler together. Preserve existing monitoring and LED behavior and document any approved contract changes.
- Treat OTA acknowledgement, flash completion, and running-version confirmation as distinct events. Reuse the sensor poll for reconciliation. For OTA changes, verify success and relevant failure paths on the target board and record any untested scenarios.
- Base documentation on source and verified behavior. Keep local `secrets.h`, `.env`, credentials, and generated firmware images out of commits.
- Keep README.md concise and focused on setup and usage.
- Provide manual testing instructions in the final response. Keep them out of README.md.
- Introduce automated tests only when explicitly requested.
- Avoid unnecessary complexity and documentation expansion.
- Commit or push only with explicit approval.
