import type {
  LensAnnotation,
  LensAnnotationEventType,
} from "../../../src/lib/lens/lens.types";

export interface LensAnnotationDocumentState {
  documentId: string;
  annotationNonce: string | null;
  annotations: LensAnnotation[];
  /**
   * Highest pin issued in this Lens session. It survives document changes so
   * a task draft that spans pages never holds two comments with one number.
   */
  annotationPinFloor: number;
}

export interface LensAnnotationStateEvent {
  type: LensAnnotationEventType;
  documentId?: string;
  annotation?: LensAnnotation;
  annotations?: LensAnnotation[];
}

export function invalidateLensAnnotationDocument(
  state: LensAnnotationDocumentState,
  next: {
    documentId: string;
    annotationNonce: string;
  },
): boolean {
  if (state.documentId === next.documentId) {
    return false;
  }

  state.documentId = next.documentId;
  state.annotationNonce = next.annotationNonce;
  state.annotations = [];
  return true;
}

export function raiseLensAnnotationPinFloor(
  state: Pick<LensAnnotationDocumentState, "annotationPinFloor">,
  pin: number | undefined,
): number {
  const current = Number.isFinite(state.annotationPinFloor) ? state.annotationPinFloor : 0;
  state.annotationPinFloor = typeof pin === "number" && Number.isFinite(pin)
    ? Math.max(current, Math.floor(pin))
    : current;
  return state.annotationPinFloor;
}

/**
 * Starting annotation mode re-bases the counter on what still needs a unique
 * number: the drafts' highest pin and the current document's live pins. Sent
 * or removed comments no longer hold numbers, so pins do not grow toward the
 * schema cap over a long session.
 */
export function resetLensAnnotationPinFloor(
  state: Pick<LensAnnotationDocumentState, "annotationPinFloor" | "annotations" | "documentId">,
  draftFloor: number,
): number {
  let floor = Number.isFinite(draftFloor) ? Math.max(0, Math.floor(draftFloor)) : 0;
  for (const annotation of state.annotations) {
    if (annotation.review.page.documentId === state.documentId && Number.isFinite(annotation.pin)) {
      floor = Math.max(floor, Math.floor(annotation.pin));
    }
  }
  state.annotationPinFloor = floor;
  return floor;
}

export function applyLensAnnotationEvent(
  state: LensAnnotationDocumentState,
  event: LensAnnotationStateEvent,
): boolean {
  if (!event.documentId || event.documentId !== state.documentId) {
    return false;
  }
  if (event.type === "select") {
    return event.annotation?.review.page.documentId === state.documentId &&
      state.annotations.some((annotation) => annotation.id === event.annotation?.id);
  }

  if (
    (event.type === "add" || event.type === "update") &&
    event.annotation?.review.page.documentId === state.documentId
  ) {
    state.annotations = [
      ...state.annotations.filter(
        (annotation) => annotation.id !== event.annotation?.id,
      ),
      event.annotation,
    ].sort((left, right) => left.pin - right.pin);
    raiseLensAnnotationPinFloor(state, event.annotation.pin);
    return true;
  }

  if (
    event.type === "remove" &&
    event.annotation?.review.page.documentId === state.documentId
  ) {
    state.annotations = state.annotations.filter(
      (annotation) => annotation.id !== event.annotation?.id,
    );
    return true;
  }

  if (
    event.type === "submit" &&
    event.annotations?.every(
      (annotation) => annotation.review.page.documentId === state.documentId,
    )
  ) {
    state.annotations = [...event.annotations].sort(
      (left, right) => left.pin - right.pin,
    );
    for (const annotation of state.annotations) {
      raiseLensAnnotationPinFloor(state, annotation.pin);
    }
    return true;
  }

  if (event.type === "clear") {
    state.annotations = [];
    return true;
  }

  return false;
}
