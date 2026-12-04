/* global Zotero */

/**
 * Paste this function into Zotero Developer > Run JavaScript (with async mode).
 * Follow it with: return await artifactWorkflow({ action: "targets" });
 * Keep the returned portable ref and stable keys between steps.
 */
// eslint-disable-next-line no-unused-vars -- the Run JavaScript caller supplies the final invocation.
async function artifactWorkflow(options, api = Zotero.ScholarSketch.api) {
  const { action, ref, canvasItemID, frameId, runKey, startedAt } = options;
  const referenceSource = (at) => ({
    agent: "artifact-reference-script",
    sessionId: runKey,
    at,
  });

  switch (action) {
    case "targets":
      return await api.canvas.listTargets();
    case "save":
      return await api.artifacts.create({
        title: "Study comparison",
        kind: "image",
        content: {
          assetId: "example-image",
          caption: "Planned participants: A (120), B (80), C (60).",
        },
        source: referenceSource(startedAt),
        assets: [
          {
            id: "example-image",
            mimeType: "image/png",
            filename: "sample-sizes.png",
            base64:
              "iVBORw0KGgoAAAANSUhEUgAAAaQAAACECAIAAABQ9cjgAAACbUlEQVR4nO3csW0QQBBFQTdEEcREZPTgKugAIdEI1SFEAMFFJwJsa1nZb6Qp4IL9L7yHHz9/Abx5D+svAPgPxA5IEDsgQeyABLEDEsQOSBA7IEHsgASxAxLEDkgQOyBB7IAEsQMSxA5IEDsg4Zmxe//h0x/rrwf4R2IHJIgdkCB2QILYAQliBySIHZDwoti9e/wG8CRiBySIHZAgdkCC2AEJYgckiB2QIHZAgtgBCWIHJIgdkCB2QILYAQliBySIHZDwKmO39WiApxI7IEHsgASxAxLEDkgQOyBB7IAEsQMSxA5IEDsgQeyABLEDEsQOSBA7IEHsgASxAxLEDkgQOyBB7ICEF8Xu45ev8Gasr5FRYgfH+hoZJXZwrK+RUWIHx/oaGSV2cKyvkVFiB8f6GhkldnCsr5FRYgfH+hoZJXZwrK+RUWIHx/oaGSV2cKyvkVFiB8f6GhkldnCsr5FRYgfH+hoZJXZwrK+RUf6zAxLEDkgQOyBB7IAEsQMSxA5IEDsgQeyABLEDEsQOSBA7IEHsgASxAxLEDkgQOyBB7IAEsQMSxA5IEDsg4UWxe/z8Hf5q/bLhInaMWL9suIgdI9YvGy5ix4j1y4aL2DFi/bLhInaMWL9suIgdI9YvGy5ix4j1y4aL2DFi/bLhInaMWL9suIgdI9YvGy5ix4j1y4aL2DFi/bLhInaMWL9suIgdI9YvGy7+swMSxA5IEDsgQeyABLEDEsQOSBA7IEHsgASxAxLEDkgQOyDhmbEDeF3EDkgQOyBB7IAEsQMSxA5IEDsgQeyABLEDEsQOSBA7IEHsgASxAxLEDkgQOyDhNwcrUlSbeFG6AAAAAElFTkSuQmCC",
          },
        ],
        idempotencyKey: `artifact-workflow:${runKey}:save`,
      });
    case "place": {
      const artifact = await api.artifacts.get(ref);
      try {
        const placement = await api.canvas.addArtifacts(
          canvasItemID,
          [{ target: artifact.ref }],
          {
            frameId,
            expectedRevision: options.canvasRevision,
            idempotencyKey: `artifact-workflow:${runKey}:place`,
          },
        );
        return { artifact, placement };
      } catch (error) {
        return { artifact, placement: { status: "failed", code: error.code } };
      }
    }
    case "read-feedback":
      return {
        artifact: await api.artifacts.get(ref),
        feedback: await api.artifacts.feedback.list(ref),
      };
    case "revise": {
      const { expectedRevision, feedbackId, revisedCaption, revisedAt } =
        options;
      const previous = await api.artifacts.getRevision(ref, expectedRevision);
      if (previous.kind !== "image")
        throw new Error("An image revision is required");
      const feedback = (await api.artifacts.feedback.list(ref)).find(
        (entry) => entry.feedbackId === feedbackId,
      );
      if (!feedback || feedback.state === "resolved")
        throw new Error("Open submitted feedback is required");
      const content = { ...previous.content, caption: revisedCaption };
      return await api.artifacts.addRevision(ref, {
        expectedRevision,
        content,
        source: referenceSource(revisedAt),
      });
    }
    case "reply":
      return await api.artifacts.feedback.reply(ref, options.feedbackId, {
        expectedRevision: options.revisionId,
        suggestedRevision: options.revisionId,
        message: options.message,
        source: referenceSource(options.revisedAt),
      });
    case "inspect": {
      const artifact = await api.artifacts.get(ref);
      const revisions = await api.artifacts.listRevisions(ref);
      const current = await api.artifacts.getRevision(ref);
      return { artifact, revisions, current };
    }
    default:
      throw new Error("Unknown artifact workflow action");
  }
}
