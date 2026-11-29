# Branch Names

Name new work branches `<type>/<module if applicable>/<short-description>`. Omit the module segment when no single module fits, giving `<type>/<short-description>`.

Use a type and module from [commits.md](commits.md) that describe the work. Write the module and description in lowercase kebab-case, keeping them short and specific. Include a local ticket identifier when it helps connect the branch to its spec.

Examples:

```txt
feat/ui/search-filter
fix/deploy/missing-env-file
docs/skills/coding-style
chore/update-tooling
```

Check local and remote branch names before creating a branch. If the name is taken, choose a more specific description or append a numeric suffix such as `-2`; preserve the existing branch.
