# Components

Compose existing controls before creating a new component. Inspect the installed control's API and defaults; add only behavior the task needs that the control does not already provide. Prefer its default presentation unless the requested behavior requires customization.

When a new component is needed, prefer `LitElement` unless the existing code in that area clearly uses a different component base. Use inheritance when the component is a specialization of the base with the same contract; use composition when it only needs to render and configure a control.

For each wrapper or helper, identify the behavior it owns and the complexity it removes from callers. Prefer direct composition when an extra layer only forwards properties or adds styling.
