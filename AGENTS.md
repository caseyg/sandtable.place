# Agent guidelines

## Show changes visually when they're ready for review

Casey reviews changes by looking at them, so every change that is ready for review comes with
something to look at:

- **A visual preview, always.** Screenshots of the change running, and the link to the preview
  deploy. Workers Builds deploys every pushed branch and comments the preview URL on the PR
  (`https://<branch>-sandtable.caseygollan.workers.dev`); `bun run preview` serves the built Worker
  locally. Put them in the PR description and in the reply that says the change is ready.
- **Before and after, where it applies.** For anything that changes what a page looks like or how
  it behaves, show the same view before and after the change, side by side or one after the other.
- **Show the part that changed.** Crop or scroll to it, and include a phone-width shot when the
  layout could differ there. For motion or interaction, a short sequence of screenshots or a GIF.
- For a change with nothing to see (a migration, a refactor), say so in one line instead.
