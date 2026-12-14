// temporary-migration: bridge-names
export function moveBridgeStorage(storage: Storage, previous: string, current: string) {
  const value = storage.getItem(previous);
  if (value === null) return;
  if (storage.getItem(current) === null) storage.setItem(current, value);
  storage.removeItem(previous);
}
// end temporary-migration: bridge-names
