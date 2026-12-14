# Legacy backend — frozen

This directory is the original Express 5 / JavaScript backend. It is **frozen** as of tag
`legacy-v1` and is excluded from the monorepo build, lint, and test pipelines.

It is kept in the repository only for reference while the TypeScript rebuild lands. Do not add
features or fixes here. Known defects in this code are documented in `docs/PRD.md` Appendix A.1;
the replacement is described in `docs/IMPLEMENTATION_PLAN.md`.

Deletion happens after the new gateway and services cover the launch surface.
