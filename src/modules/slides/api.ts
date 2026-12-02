import { slidesReview } from "./review";
import { slidesService } from "./service";

export const slidesApi = {
  version: 1,
  create: slidesService.create,
  read: slidesService.read,
  update: slidesService.update,
  list: slidesService.list,
  getAsset: slidesService.getAsset,
  getReviewBundle: slidesReview.getReviewBundle,
  postQuestion: slidesReview.postQuestion,
  replyThread: slidesReview.replyThread,
};
