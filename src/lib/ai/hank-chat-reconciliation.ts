export interface ChatMessageIdentity {
  id: string;
  role: "user" | "assistant";
  requestId?: string | null;
}

export function unsavedChatMessages<T extends ChatMessageIdentity>(
  saved: readonly ChatMessageIdentity[],
  pending: readonly T[],
): T[] {
  const savedIds = new Set(saved.map((message) => `${message.role}:${message.id}`));
  const savedRequests = new Set(
    saved
      .filter((message) => message.requestId)
      .map((message) => `${message.role}:${message.requestId}`),
  );
  return pending.filter(
    (message) =>
      !savedIds.has(`${message.role}:${message.id}`) &&
      !(message.requestId && savedRequests.has(`${message.role}:${message.requestId}`)),
  );
}

export function reconcileChatMessages<T extends ChatMessageIdentity>(
  saved: readonly T[],
  pending: readonly T[],
): T[] {
  // Text and attachment names are not identities: staff may intentionally repeat them.
  return [...saved, ...unsavedChatMessages(saved, pending)];
}
