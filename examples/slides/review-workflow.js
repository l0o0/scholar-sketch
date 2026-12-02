// Run in Zotero's JavaScript console. Select an imported slide attachment in the library first.
// Pick a submitted comment. The output includes the immutable pre-edit revision.
(async (itemID) => {
  const { slides } = globalThis.Zotero.ScholarSketch.api;
  const bundle = await slides.getReviewBundle(itemID);
  const thread = bundle.threads.find(
    (entry) =>
      !entry.resolved &&
      entry.anchor.blockId &&
      entry.messages.some((msg) => msg.source.agent === "human"),
  );
  if (!thread) throw new Error("Submit a comment on a text block first.");
  const feedback = thread.messages.findLast(
    (msg) => msg.source.agent === "human",
  );
  const current = await slides.read(itemID);
  if (current.revision !== bundle.revision)
    throw new Error("Review the changed deck first.");
  const { slideId, blockId } = thread.anchor;
  const block = current.deck.slides
    .find((slide) => slide.id === slideId)
    ?.blocks.find((part) => part.id === blockId);
  if (!block || block.type === "image")
    throw new Error("The selected text block is unavailable.");
  const source = {
    agent: "Slides example",
    sessionId: "slide-review-example",
    at: new Date().toISOString(),
  };
  await slides.replyThread(itemID, {
    expectedRevision: current.revision,
    threadId: thread.id,
    messageId: feedback.id,
    source,
    body: "I have read this comment. Which wording would you prefer?",
  });
  return {
    target: bundle.target,
    reviewedRevision: current.revision,
    slideId,
    blockId,
    feedbackId: feedback.id,
  };
})(globalThis.Zotero.getActiveZoteroPane().getSelectedItems()[0]?.id);
