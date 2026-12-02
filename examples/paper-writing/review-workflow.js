/* global Zotero */

/**
 * In Zotero's Run JavaScript window, enable async mode and call
 * proposeRevision(itemID, threadID, candidates, previousRevision). Supply two or more
 * candidates with replacement and reason fields. The manuscript must
 * already have a researcher-submitted comment on the passage to revise.
 */
// eslint-disable-next-line no-unused-vars -- the Run JavaScript caller supplies the arguments.
async function proposeRevision(itemID, threadID, candidates, previousRevision) {
  const api = Zotero.ScholarSketch.api;
  const md = api.markdown;
  const bundle = await md.getReviewBundle(itemID, previousRevision);
  const thread = bundle.threads.find((t) => t.id === threadID && !t.resolved);
  const context = bundle.context.find((c) => c.threadId === threadID);
  if (!thread || !context?.range)
    throw new Error("Select an open comment with a current location.");
  if (
    bundle.changes &&
    (!bundle.changes.available ||
      bundle.changes.changes.length ||
      bundle.changes.truncated)
  ) {
    return {
      needsReview: true,
      revision: bundle.revision,
      changes: bundle.changes,
      context,
    };
  }
  const source = {
    agent: "Manuscript editor",
    sessionId: "sample-language-edit",
    at: new Date().toISOString(),
  };
  const { from, to } = context.range;
  const quote = thread.anchor.quote;
  const result = await md.suggest(itemID, {
    expectedRevision: bundle.revision,
    from,
    to,
    quote,
    source,
    feedbackIds: thread.messages.map((message) => message.id),
    candidates,
  });
  await md.postSummary(itemID, {
    expectedRevision: bundle.revision,
    source,
    body: "Submitted alternative revisions for the selected passage.",
  });
  await api.sync.finishBatch([itemID]);
  return { kind: result.kind, revision: result.revision, threadID };
}
