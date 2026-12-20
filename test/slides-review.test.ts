import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { slidesApi } from "../src/modules/slides/api.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import { slidesReview } from "../src/modules/slides/review.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";

test("a slide review quotes the visible measurement and source label", async (t) => {
  await setupSlides(t);
  const initial = await slidesApi.create({
    deck: {
      ...sampleDeck,
      slides: [
        {
          id: "data",
          layout: "fact",
          blocks: [
            { id: "mean", type: "heading", text: "{{mean}}" },
            {
              id: "citation",
              type: "text",
              text: "Source [p. 2](zotero://open-pdf/library/items/ABCD1234?page=2)",
            },
            { id: "table", type: "text", text: "A | B\n--- | ---\n1 | 2" },
          ],
        },
      ],
    },
    source: sampleSource,
  });
  const review = await slidesReview.saveDraft(initial.ref, {
    expectedRevision: initial.revision,
    anchor: { slideId: "data" },
    body: "Check the result",
  });
  assert.equal(
    review.anchor.snapshot.text,
    "1.5\nSource p. 2\nA | B\n--- | ---\n1 | 2",
  );
});

test("slide review is private until submitted, follows specific feedback, and keeps deleted anchors", async (t) => {
  const fixture = await setupSlides(t);
  const initial = await slidesApi.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const target = initial.ref;
  const [slide] = initial.deck.slides;
  const block = slide.blocks.find(
    (entry) => entry.type === "text" || entry.type === "heading",
  );
  assert.ok(block);
  const anchor = {
    slideId: slide.id,
    blockId: block.id,
    pin: { x: 725, y: 217 },
  };
  const page = await slidesReview.saveDraft(target, {
    expectedRevision: initial.revision,
    anchor: { slideId: slide.id },
    body: "A private page comment",
  });
  assert.equal(page.anchor.snapshot.slideIndex, 0);
  assert.equal(page.anchor.blockId, undefined);
  assert.equal((await slidesApi.getReviewBundle(target)).threads.length, 0);
  assert.equal(
    (await slidesReview.list(target)).threads[0].messages[0].body,
    "A private page comment",
  );

  const question = await slidesApi.postQuestion(target, {
    expectedRevision: initial.revision,
    anchor,
    body: "Which result is this?",
    source: sampleSource,
  });
  assert.equal(question.anchor.snapshot.text, block.text);
  assert.deepEqual(
    (await slidesApi.getReviewBundle(target)).threads[0].anchor.pin,
    anchor.pin,
  );
  const questionId = question.messages[0].id;
  fixture.setUser(43);
  assert.equal(
    (await slidesReview.list(target)).threads.some(({ id }) => id === page.id),
    false,
  );
  const draft = await slidesReview.saveDraft(target, {
    expectedRevision: initial.revision,
    threadId: question.id,
    messageId: questionId,
    body: "A private answer from the second author",
  });
  const answer = draft.messages.at(-1)!;
  assert.equal(answer.inReplyTo, questionId);
  assert.equal(answer.state, "draft");
  assert.deepEqual(
    (await slidesApi.getReviewBundle(target)).threads[0].messages.map(
      ({ id }) => id,
    ),
    [questionId],
  );
  await assert.rejects(
    slidesApi.replyThread(target, {
      expectedRevision: initial.revision,
      threadId: question.id,
      messageId: answer.id,
      body: "Cannot react to a private answer",
      source: sampleSource,
    }),
    { code: "FEEDBACK_NOT_FOUND" },
  );
  await assert.rejects(
    slidesApi.update(target, {
      expectedRevision: initial.revision,
      source: sampleSource,
      feedbackIds: [answer.id],
      patch: {
        slideId: slide.id,
        blockId: block.id,
        value: { ...block, text: "This must not be applied" },
      },
    }),
    { code: "FEEDBACK_NOT_FOUND" },
  );
  assert.equal((await slidesApi.read(target)).revision, initial.revision);

  await slidesReview.submit(target, question.id, answer.id);
  const newDeck = {
    ...initial.deck,
    slides: initial.deck.slides.map((entry) =>
      entry.id === slide.id
        ? { ...entry, blocks: entry.blocks.filter(({ id }) => id !== block.id) }
        : entry,
    ),
  };
  const updated = await slidesApi.update(target, {
    expectedRevision: initial.revision,
    deck: newDeck,
    source: sampleSource,
    feedbackIds: [answer.id],
  });
  assert.deepEqual(updated.feedbackIds, [answer.id]);
  await assert.rejects(
    slidesApi.replyThread(target, {
      expectedRevision: initial.revision,
      threadId: question.id,
      messageId: answer.id,
      body: "Do not apply old revision",
      source: sampleSource,
    }),
    { code: "WRITE_CONFLICT", currentRevision: updated.revision },
  );
  const replied = await slidesApi.replyThread(target, {
    expectedRevision: updated.revision,
    threadId: question.id,
    messageId: answer.id,
    body: "Addressed in the current revision",
    source: sampleSource,
  });
  assert.equal(replied.messages.at(-1)?.inReplyTo, answer.id);
  assert.equal(replied.resolved, false);
  assert.equal(replied.baseRevision, initial.revision);
  assert.deepEqual(replied.anchor, question.anchor);
  assert.equal(
    updated.deck.slides[0].blocks.some(({ id }) => id === block.id),
    false,
  );
  const oldAnchorDraft = await slidesReview.saveDraft(target, {
    expectedRevision: initial.revision,
    allowPrevious: true,
    anchor,
    body: "An unsent annotation in an older open revision",
  });
  assert.deepEqual(oldAnchorDraft.anchor, question.anchor);

  fixture.setUser(99);
  await assert.rejects(slidesReview.withdraw(target, question.id, answer.id), {
    code: "INVALID_STATE",
  });
  await slidesReview.resolve(target, question.id, true);
  await assert.rejects(
    slidesApi.replyThread(target, {
      expectedRevision: updated.revision,
      threadId: question.id,
      messageId: questionId,
      body: "Resolved questions are closed",
      source: sampleSource,
    }),
    { code: "INVALID_STATE" },
  );
  await slidesReview.resolve(target, question.id, false);
  fixture.setUser(43);
  await slidesReview.withdraw(target, question.id, answer.id);
  const shared = await slidesApi.getReviewBundle(target);
  assert.equal(
    shared.threads[0].messages.some(({ id }) => id === answer.id),
    false,
  );
  assert.equal(shared.threads[0].messages.at(-1)?.inReplyTo, answer.id);
  const own = await slidesReview.list(target);
  assert.equal(
    own.threads
      .find(({ id }) => id === question.id)
      ?.messages.find(({ id }) => id === answer.id)?.state,
    "draft",
  );

  const exported = await slidesReview.exportSubmitted(target, initial.revision);
  assert.equal(exported.revision, initial.revision);
  assert.deepEqual(exported.threads, shared.threads);
  assert.equal(
    JSON.stringify(exported).includes(oldAnchorDraft.messages[0].body),
    false,
  );
  assert.deepEqual(
    (await slidesReview.exportSubmitted(target, updated.revision)).threads,
    [],
  );
  const item = await Zotero.Items.getAsync(initial.itemID);
  assert.ok(item);
  const sidecar = path.join(
    Zotero.Attachments.getStorageDirectory(item).path,
    "review",
    "slides-review.json",
  );
  const onDisk = await fs.readFile(sidecar, "utf8");
  assert.equal(onDisk.includes("A private page comment"), false);
  assert.equal(onDisk.includes(answer.body), false);
  assert.equal(onDisk.includes("Addressed in the current revision"), true);
});

test("first account binding publishes one slide review even when upload registration fails", async (t) => {
  const fixture = await setupSlides(t);
  const slide = await slidesApi.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  fixture.setUser(0);
  const draft = await slidesReview.saveDraft(slide.ref, {
    expectedRevision: slide.revision,
    anchor: { slideId: slide.deck.slides[0].id },
    body: "Offline slide review",
  });
  const original = draft.messages[0];
  assert.ok(original.author?.startsWith("local:"));
  fixture.setUser(61);
  const own = await slidesReview.list(slide.ref);
  assert.equal(own.threads[0].messages[0].id, original.id);
  const item = fixture.item(slide.itemID);
  item.attachmentSyncState = 2;
  const uploadFailure = t.mock.method(item, "saveTx", async () => {
    throw new Error("Simulated upload registration failure");
  });
  await slidesReview.submit(slide.ref, draft.id, original.id);
  assert.equal(uploadFailure.mock.callCount(), 1);
  assert.equal(
    (await slidesReview.list(slide.ref)).threads[0].messages[0].state,
    "submitted",
  );
  uploadFailure.mock.restore();
  await slidesReview.submit(slide.ref, draft.id, original.id);
  const first = (await slidesApi.getReviewBundle(slide.ref)).threads[0]
    .messages;
  assert.equal(first.length, 1);
  assert.equal(first[0].id, original.id);
  assert.equal(first[0].author, "zotero:61");
  fixture.setUser(62);
  await assert.rejects(
    slidesReview.withdraw(slide.ref, draft.id, original.id),
    { code: "INVALID_STATE" },
  );
});

test("losing group file access during the final shared review read keeps feedback private", async (t) => {
  const fixture = await setupSlides(t);
  const deck = await slidesApi.create({
    libraryID: 5,
    deck: sampleDeck,
    source: sampleSource,
  });
  const target = deck.ref;
  const anchor = { slideId: deck.deck.slides[0].id };
  await slidesApi.postQuestion(target, {
    expectedRevision: deck.revision,
    anchor,
    body: "Existing public question",
    source: sampleSource,
  });
  const draft = await slidesReview.saveDraft(target, {
    expectedRevision: deck.revision,
    anchor,
    body: "Unsubmitted personal feedback",
  });
  const item = await Zotero.Items.getAsync(deck.itemID);
  assert.ok(item);
  const shared = path.join(
    Zotero.Attachments.getStorageDirectory(item).path,
    "review",
    "slides-review.json",
  );
  const previous = await fs.readFile(shared, "utf8");
  const read = Zotero.File.getContentsAsync;
  let reviewReads = 0;
  const replaceRead = t.mock.method(
    Zotero.File,
    "getContentsAsync",
    async (file: string) => {
      const content = await read(file);
      if (file === shared && ++reviewReads === 2)
        fixture.group.filesEditable = false;
      return content;
    },
  );

  await assert.rejects(
    slidesReview.submit(target, draft.id, draft.messages[0].id),
    { code: "READ_ONLY" },
  );
  replaceRead.mock.restore();
  assert.equal(reviewReads, 2);
  assert.equal(await fs.readFile(shared, "utf8"), previous);
  assert.equal((await slidesApi.getReviewBundle(target)).threads.length, 1);
  assert.equal(
    (await slidesReview.list(target)).threads.find(({ id }) => id === draft.id)
      ?.messages[0].state,
    "draft",
  );

  fixture.group.filesEditable = true;
  await slidesReview.submit(target, draft.id, draft.messages[0].id);
  assert.equal((await slidesApi.getReviewBundle(target)).threads.length, 2);
});

test("slide source history reads attached revision ancestry after reopening", async (t) => {
  await setupSlides(t);
  const first = await slidesApi.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const updatedSource = { ...sampleSource, sessionId: "revision-agent" };
  const second = await slidesApi.update(first.ref, {
    deck: { ...sampleDeck, title: "Revised results" },
    expectedRevision: first.revision,
    source: updatedSource,
  });
  const history = await slidesService.listSourceRevisions(first.itemID);
  assert.deepEqual(
    history.map(({ revision, source }) => [revision, source.sessionId]),
    [
      [second.revision, "revision-agent"],
      [first.revision, sampleSource.sessionId],
    ],
  );
});
