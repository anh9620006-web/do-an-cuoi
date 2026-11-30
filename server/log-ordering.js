export const logReceivedAtSort = Object.freeze({ receivedAt: -1 });

export function compareLogsByReceivedAtDescending(first, second) {
  return new Date(second.receivedAt).getTime() - new Date(first.receivedAt).getTime();
}
