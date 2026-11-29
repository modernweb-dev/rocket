# APIs and Functions

Keep function signatures easy to read at the call site. Prefer positional parameters only when their meaning is obvious and the argument list stays short.

When a function would take more than two parameters, prefer a single object parameter with named properties:

```js
foo({ some: 'stuff', safe: true, retries: 2 });
```

Avoid signatures that require readers to remember positional meaning:

```js
foo('stuff', true, 2);
```

Also prefer an object parameter for fewer arguments when a primitive or boolean flag would be ambiguous at the call site:

```js
foo({ some: 'stuff', safe: true });
```

Keep existing public APIs stable unless the task explicitly includes changing callers. For private helpers, update the call sites when the object form makes the code clearer.

Prefer named local functions for callbacks containing branching, mutation or a meaningful domain operation. Keep short projections and predicates inline when their meaning is clear at the call site.

Follow the surrounding template, request or calculation pattern. Add an abstraction when it hides a coherent responsibility and reduces what callers must understand; moving code to another file alone is not a simplification. Derive an operation from its existing authoritative state when possible, rather than introducing a second flag that can disagree with it.

Share helpers when callers need the same behavior and should change together. Keep request handling in its endpoint when workflows differ; similar request plumbing alone is not a reason to couple them.
